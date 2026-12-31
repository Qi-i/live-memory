import type { RecordRepository } from "../ports/RecordRepository";
import type { CloudRecordAdapter } from "../ports/CloudRecordAdapter";
import type { RevisionBaselineStore } from "../sync/baselines";
import { recordRevision, canUseWebEditClock, isCloudMediaEnrichment, safeReconcileRecord } from "../sync/revision";
import { decideRecordSync, webEditClock, newCloudOriginalWindow, type RecordSyncAction } from "../sync/policy";

/** No record content or private IDs leave this report. */
export interface ReadOnlySyncAudit {
  provider: "personal" | "account" | "secure-account";
  checkedRecords: number;
  localRecords: number;
  remoteRecords: number;
  actions: Record<RecordSyncAction, number>;
  unresolved: number;
  /** Diagnostic only. This is NOT permission to enable cloud writes. */
  requiresMigrationReview: boolean;
}

const ALL_ACTIONS: RecordSyncAction[] = [
  "unchanged", "push-new", "pull-new", "push", "pull",
  "conflict", "unbased-divergence", "defer-absence",
];

/**
 * Migration preflight: compare local and remote through *the same* semantic
 * revisions used by the new engine, but do not mutate cloud, IndexedDB or the
 * last-acknowledged baseline. No data is printed or included in the report.
 */
export async function auditSyncReadOnly(
  local: Pick<RecordRepository, "scope" | "list">,
  cloud: Pick<CloudRecordAdapter, "provider" | "identity" | "accountScope" | "includeMedia" | "list" | "listForSync">,
  baselines: Pick<RevisionBaselineStore, "read">,
  webClock?:number,
): Promise<ReadOnlySyncAudit> {
  if (!local.scope || !cloud.identity.trim() || cloud.accountScope !== local.scope) {
    throw new Error("Sync audit account or provider identity mismatch");
  }
  const [localRecords, cloudRows] = await Promise.all([local.list(), (cloud.listForSync?.() ?? cloud.list())]);
  const locals = new Map(localRecords.map((row) => [row.id, row]));
  const remotes = new Map(cloudRows.map((row) => [row.record.id, row.record]));
  if (locals.size !== localRecords.length || remotes.size !== cloudRows.length) {
    throw new Error("Duplicate record IDs: audit cannot establish safe revisions");
  }
  const actions = Object.fromEntries(ALL_ACTIONS.map((action) => [action, 0])) as Record<RecordSyncAction, number>;
  const ids = new Set([...locals.keys(), ...remotes.keys()]);
  for (const id of ids) {
    const onDevice = locals.get(id);
    const inCloud = remotes.get(id);
    const lr=onDevice?await recordRevision(onDevice,cloud.includeMedia):undefined;
    const rr=inCloud?await recordRevision(inCloud,cloud.includeMedia):undefined;
    const safe=onDevice&&inCloud&&lr!==rr&&cloud.provider==="secure-account"
      ?await safeReconcileRecord(onDevice,inCloud,cloud.includeMedia,baselines.read(id)):undefined;
    if(safe){actions[safe.kind==="merge"?"push":"pull"]++;continue;}
    const decision = decideRecordSync({
      localRevision:lr,
      remoteRevision:rr,
      acknowledgedRevision: baselines.read(id),
      cloudMediaEnrichment:cloud.provider==="secure-account"&&cloud.includeMedia&&!!onDevice&&!!inCloud&&isCloudMediaEnrichment(onDevice,inCloud),
    });
    actions[decision.action] += 1;
  }
  const unresolved = actions.conflict + actions["unbased-divergence"] + actions["defer-absence"];
  return {
    provider: cloud.provider,
    checkedRecords: ids.size,
    localRecords: localRecords.length,
    remoteRecords: cloudRows.length,
    actions,
    unresolved,
    requiresMigrationReview: unresolved > 0,
  };
}


export type SyncStatusMessage = {label: string; detail: string};

export function describeRecordSyncStatus(counts: {
  upload?: number; download?: number; conflicts?: number;
  missingHistory?: number; reconcile?: number;
}): SyncStatusMessage | null {
  const {upload=0, download=0, conflicts=0, missingHistory=0, reconcile=0}=counts;
  const details=[
    download ? `${download} 条待从云端下载` : "",
    upload ? `${upload} 条待上传` : "",
    conflicts ? `${conflicts} 条在网页和云端均有修改，需核对` : "",
    missingHistory ? `${missingHistory} 条缺少上次同步记录，需核对两端内容` : "",
    reconcile ? `${reconcile} 条待重新核对，未覆盖原档案` : "",
  ].filter(Boolean);
  return details.length ? {
    label: conflicts ? "两端改动待合并" : missingHistory ? "版本待对齐" : "待同步",
    detail: details.join("；")+"。",
  } : null;
}

export function describeSyncAudit({actions}: Pick<ReadOnlySyncAudit, "actions">): SyncStatusMessage | null {
  return describeRecordSyncStatus({
    upload:actions.push+actions["push-new"], download:actions.pull+actions["pull-new"],
    conflicts:actions.conflict, missingHistory:actions["unbased-divergence"], reconcile:actions["defer-absence"],
  });
}

export function describeSyncRun(result: {
  reviews: ReadonlyArray<{action: "conflict" | "unbased-divergence"}>;
  deferredIds: readonly string[];
  mediaDeferredIds?: readonly string[];
}): SyncStatusMessage | null {
  const conflicts=result.reviews.filter(item=>item.action==="conflict").length;
  const mediaCount = new Set(result.mediaDeferredIds).size;
  const other = describeRecordSyncStatus({
    conflicts, missingHistory:result.reviews.length-conflicts,
    reconcile:Math.max(0,result.deferredIds.length-mediaCount),
  });
  if (!mediaCount) return other;
  return { label:other?.label&&other.label!=="待同步" ? other.label : "图片待核验",
    detail:(other?.detail??"")+mediaCount+" 条档案的图片未能核验，已保留本机原件。" };
}
