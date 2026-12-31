import type { EventRecord } from "../../domain";
import { RemoteRevisionChanged, type CloudRecordAdapter, type CloudRecordEnvelope } from "../ports/CloudRecordAdapter";
import type { RecordRepository } from "../ports/RecordRepository";
import type { RevisionBaselineStore, RevisionEntry } from "../sync/baselines";
import { recordRevision, recordContentEqual, canUseWebEditClock, isCloudMediaEnrichment, safeReconcileRecord } from "../sync/revision";
import { decideRecordSync, webEditClock, newCloudOriginalWindow } from "../sync/policy";
import type { RecordSyncAction, SyncActivity } from "../sync/policy";

export interface SyncReviewItem {
  recordId: string;
  action: Extract<RecordSyncAction, "conflict" | "unbased-divergence">;
  local: EventRecord;
  remote: EventRecord;
}

export type SyncPhase = "account" | "ledger-read" | "read" | "compare" | "upload" | "download" | "ledger-write";
export type SyncOptions = { newRecordPolicy?: "none" | "pull-only" | "both"; restoreMissingOnly?: true; onPhase?: (phase: SyncPhase) => void; webClock?:number };

export interface SyncRunResult {
  downloadedIds: string[];
  uploadedIds: string[];
  deferredIds: string[];
  reviews: SyncReviewItem[];
  mediaDeferredIds?: string[];
  activity: SyncActivity;
}

/**
 * V3 application service. One sync round:
 *  1. Snapshot local and remote state without mutating either;
 *  2. Resolve each record against the last REMOTELY ACKNOWLEDGED revision;
 *  3. Conditionally write uploads using cloud CAS;
 *  4. Atomically apply only safe downloads against current local records;
 *  5. Acknowledge what the server actually accepted.
 *
 * Existing V2 adapters are intentionally NOT wired to this service until the
 * CAS RPC and safe baseline migration are complete. This service never assumes
 * "newer timestamp wins" and never clears the local record store.
 */
function mediaBlocked(error: unknown): boolean {
  return error instanceof Error && /^V3_(?:ACCOUNT_MEDIA_|OFFLINE_MEDIA_|OFFLINE_CACHE_UNAVAILABLE|MEDIA_UPLOAD_REQUIRED)/.test(error.message);
}

export async function synchronizeRecords(
  local: RecordRepository,
  cloud: CloudRecordAdapter,
  baselines: Pick<RevisionBaselineStore, "read" | "acknowledge">,
  options: SyncOptions = {},
): Promise<SyncRunResult> {
  if (!local.scope || cloud.accountScope !== local.scope) {
    throw new Error("Sync was refused because the account scopes are different");
  }
  if (!cloud.identity.trim()) throw new Error("A cloud provider identity is required");

  options.onPhase?.("read");
  const snapshot = await local.list();
  const remoteRecords = await (cloud.listForSync?.() ?? cloud.list());
  // The core must NOT assume every transport returns trustworthy unique IDs.
  // A malformed/duplicate row could collapse in Map() and cause the wrong
  // cloud revision to overwrite another device's archive. Abort the entire
  // round BEFORE any CAS, local transaction or baseline acknowledgement.
  if (!Array.isArray(snapshot) || !Array.isArray(remoteRecords) ||
      snapshot.some(record => typeof record?.id !== "string" || !record.id.trim()) ||
      remoteRecords.some(row => typeof row?.record?.id !== "string" ||
        !row.record.id.trim() || typeof row.serverRevision !== "string" ||
        !/^[1-9]\d*$/.test(row.serverRevision))) {
    throw new Error("V3_SYNC_AMBIGUOUS_SNAPSHOT");
  }
  const localById = new Map(snapshot.map((record) => [record.id, record]));
  const remoteById = new Map(remoteRecords.map((row) => [row.record.id, row]));
  if (localById.size !== snapshot.length || remoteById.size !== remoteRecords.length) {
    throw new Error("V3_SYNC_AMBIGUOUS_SNAPSHOT");
  }
  const allIds = new Set([...localById.keys(), ...remoteById.keys()]);
  const downloadedIds: string[] = [];
  const uploadedIds: string[] = [];
  const deferred = new Set<string>();
  const mediaDeferredIds: string[] = [];
  const reviews: SyncReviewItem[] = [];
  const downloadCandidates: EventRecord[] = [];
  const clockPullIds = new Set<string>();
  const toUpload: Array<{ record: EventRecord; expected: string | null; original?:EventRecord }> = [];
  const toAcknowledge: RevisionEntry[] = [];

  options.onPhase?.("compare");
  for (const id of allIds) {
    const onDevice = localById.get(id);
    // Empty-browser recovery imports absent rows only. The browser may cease
    // to be empty between preflight and this snapshot, e.g. in another tab.
    if (options.restoreMissingOnly && onDevice) continue;
    const envelope = remoteById.get(id);
    const inCloud = envelope?.record;
    const remoteRevision=inCloud?await recordRevision(inCloud,cloud.includeMedia):undefined;
    const localRevision=onDevice?await recordRevision(onDevice,cloud.includeMedia):undefined;
    const base=baselines.read(id);
    const safe=onDevice&&inCloud&&localRevision!==remoteRevision&&cloud.provider==="secure-account"
      ?await safeReconcileRecord(onDevice,inCloud,cloud.includeMedia,base):undefined;
    if(safe?.kind==="merge"&&onDevice&&envelope){
      toUpload.push({record:safe.record,expected:envelope.serverRevision,original:onDevice});continue;
    }
    if(safe?.kind==="equivalent"&&inCloud){
      downloadCandidates.push(inCloud);clockPullIds.add(id);continue;
    }
    const decision = decideRecordSync({
      localRevision,
      remoteRevision,
      acknowledgedRevision: baselines.read(id),
      cloudMediaEnrichment:cloud.provider==="secure-account"&&cloud.includeMedia&&!!onDevice&&!!inCloud&&isCloudMediaEnrichment(onDevice,inCloud),
    });

    switch (decision.action) {
      case "unchanged":
        if (remoteRevision) toAcknowledge.push({ id, revision: remoteRevision });
        break;
      case "pull-new":
        if (options.newRecordPolicy === "none") { deferred.add(id); break; }
      case "pull":
        if (inCloud) {
          downloadCandidates.push(inCloud);
          if(decision.reason.startsWith("cloud-edit-clearly-newer")||decision.reason==="cloud-media-enrichment")clockPullIds.add(id);
        }
        break;
      case "push-new":
        if (options.newRecordPolicy === "none" || options.newRecordPolicy === "pull-only") { deferred.add(id); break; }
      case "push":
        if (onDevice) toUpload.push({ record: onDevice, expected: envelope?.serverRevision ?? null });
        break;
      case "defer-absence":
        deferred.add(id);
        break;
      case "conflict":
      case "unbased-divergence":
        if (onDevice && inCloud) reviews.push({ recordId: id, action: decision.action, local: onDevice, remote: inCloud });
        break;
    }
  }

  // Compare against LIVE device state before upload. An editor may have saved
  // again while our cloud listing request was in flight.
  if (toUpload.length) options.onPhase?.("upload");
  for (const candidate of toUpload) {
    const current = local.readCurrentForUpload
      ? await local.readCurrentForUpload(candidate.record.id)
      : (await local.list()).find((record) => record.id === candidate.record.id);
    if (!current || !recordContentEqual(current, candidate.original??candidate.record, cloud.includeMedia)) {
      deferred.add(candidate.record.id);
      continue;
    }
    let acknowledged: CloudRecordEnvelope;
    try {
      // Account-cloud text backups must not receive private photos, ticket scans
      // or media deletion history even if a future adapter forgets to filter.
      const upload = cloud.includeMedia
        ? candidate.record
        : { ...candidate.record, media: [], mediaTombstones: undefined };
      acknowledged = await cloud.compareAndSwap(upload, candidate.expected);
    } catch (error) {
      if (error instanceof RemoteRevisionChanged || mediaBlocked(error)) {
        if (mediaBlocked(error)) mediaDeferredIds.push(candidate.record.id);
        // Re-check instead of inventing a conflict from one failed CAS.
        deferred.add(candidate.record.id);
        continue;
      }
      throw error;
    }
    if(!acknowledged?.record || acknowledged.record.id!==candidate.record.id ||
       typeof acknowledged.serverRevision!=="string" || !/^[1-9]\d*$/.test(acknowledged.serverRevision) ||
       !Number.isSafeInteger(Number(acknowledged.serverRevision)) ||
       Number(acknowledged.serverRevision)<=Number(candidate.expected??"0")){
      throw new Error("V3_SYNC_RECEIPT_IDENTITY_MISMATCH");
    }
    uploadedIds.push(candidate.record.id);
    // The server may have normalized media references. Apply its response only
    // if there has been no new local edit in the meantime.
    if(local.applyUploadReceipt){
      if(!await local.applyUploadReceipt(candidate.original??candidate.record,acknowledged.record,cloud.includeMedia))deferred.add(candidate.record.id);
    }else{
      const confirmed=await local.applyRemoteIfUnchanged(snapshot,[acknowledged.record],{includeMedia:cloud.includeMedia});
      confirmed.deferredIds.forEach(id=>deferred.add(id));
    }
    toAcknowledge.push({
      id: candidate.record.id,
      revision: await recordRevision(acknowledged.record, cloud.includeMedia),
    });
  }

  if (downloadCandidates.length) {
    options.onPhase?.("download");
    // Images must be actual verified offline bytes, not expiring signed URLs,
    // BEFORE any new local record is committed or its baseline acknowledged.
    const durableCandidates: EventRecord[] = [];
    for (const candidate of downloadCandidates) {
      try{durableCandidates.push(cloud.prepareIncoming
        ? await cloud.prepareIncoming(candidate)
        : candidate);}
      catch(error){if(mediaBlocked(error)){deferred.add(candidate.id);mediaDeferredIds.push(candidate.id);continue;}throw error;}
    }
    let verified=durableCandidates;
    if(durableCandidates.some(row=>clockPullIds.has(row.id))){
      const latest=new Map((await (cloud.listForSync?.() ?? cloud.list())).map(row=>[row.record.id,row]));
      verified=durableCandidates.filter(row=>{
        if(!clockPullIds.has(row.id))return true;
        const before=remoteById.get(row.id), current=latest.get(row.id);
        if(before&&current&&before.serverRevision===current.serverRevision&&recordContentEqual(before.record,current.record,cloud.includeMedia))return true;
        deferred.add(row.id);
        return false;
      });
    }
    const accepted = await local.applyRemoteIfUnchanged(snapshot, verified, { includeMedia: cloud.includeMedia });
    downloadedIds.push(...accepted.acceptedIds);
    accepted.deferredIds.forEach((id) => deferred.add(id));
    for (const acceptedId of accepted.acceptedIds) {
      const envelope = remoteById.get(acceptedId);
      if (envelope) {
        toAcknowledge.push({
          id: acceptedId,
          revision: await recordRevision(envelope.record, cloud.includeMedia),
        });
      }
    }
  }

  // Acknowledgements are content digests only, not syncedAt=Date.now().
  // Each provider retains a separate baseline store.
  if (toAcknowledge.length) baselines.acknowledge(toAcknowledge);
  const activity: SyncActivity = reviews.length
    ? { type: "conflict", count: reviews.length }
    : downloadedIds.length
      ? { type: "transferred", direction: "pull", changedRecords: downloadedIds.length }
      : uploadedIds.length
        ? { type: "transferred", direction: "push", changedRecords: uploadedIds.length }
        : { type: "connected" };

  return {
    downloadedIds,
    uploadedIds,
    deferredIds: Array.from(deferred),
    reviews,
    ...(mediaDeferredIds.length ? { mediaDeferredIds } : {}),
    activity,
  };
}
