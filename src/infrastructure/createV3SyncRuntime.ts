import type { AppSettings, EventRecord } from "../domain";
import { inspectLegacyV3Adoption } from "../core/application/inspectLegacyV3Adoption";
import { recordRevision, recordContentEqual, stableSerialize, semanticSyncFields } from "../core/sync/revision";
import { matchesNoteFix, planFestivalNotes, type NotePlan, type NoteResult } from "../core/application/repairTemplateNotes";
import { blankRecord } from "../seeds";
import { composeQiHubMemoryRecord, type QiHubMemoryCommand } from "./qihubNativeMemoryFields";
import { currentStorageScope, currentStorageEpoch } from "../storage";
import { getAccountClient, makeSupabaseClient } from "../supabase";
import { hasVerifiedOfflineMedia, persistVerifiedOfflineMedia, resolveMediaSource } from "../mediaCache";
import { SupabaseV3MediaTransport, V3_PRIVATE_MEDIA_BUCKET, type V3MediaStorageClient } from "./supabase/V3MediaTransport";
import { SupabaseV3AccountMediaTransport } from "./supabase/V3AuthenticatedMediaTransport";
import type { V3MediaTransport } from "./supabase/V3MediaTransport";
import { IndexedDbRecordRepository } from "./indexedDb/recordRepository";
import { IndexedDbRevisionLedger } from "./indexedDb/revisionLedger";
import { SupabaseV3RecordAdapter, type V3RpcClient } from "./supabase/V3CloudRecordAdapter";
import { auditSyncReadOnly, type ReadOnlySyncAudit } from "../core/application/auditSyncReadOnly";
import { reviewMigrationReadOnly, type MigrationReview, type MigrationReviewItem } from "../core/application/reviewMigrationReadOnly";
import { synchronizeWithLedger } from "../core/application/synchronizeWithLedger";
import { bootstrapEquivalentBaselines, type BaselineBootstrapReport } from "../core/application/bootstrapEquivalentBaselines";
import type { SyncPhase, SyncRunResult } from "../core/application/synchronizeRecords";
import type { CloudRecordEnvelope } from "../core/ports/CloudRecordAdapter";
import {parseConcertMediaRepair,previewConcertMediaRepair,applyConcertMediaRepair} from "../core/application/concertMediaRepair";
import {runQueuedConcertRepair} from "../core/application/queuedConcertRepair";
import {displayConcertTitle} from "../core/application/eventTitle";
import {cleanImportInstructions,previewImportInstructions,type ImportInstructionApproval} from "../core/application/cleanImportInstructions";
import {readInlineOriginal,verifyUnbasedMedia,type MediaProofReceipt} from "../core/application/verifyUnbasedMedia";

async function verifyAccountMediaCache<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); }
  catch (error) {
    if (error instanceof Error && /^V3_OFFLINE_/.test(error.message)) throw error;
    // Exceptions from CacheStorage are browser-specific (quota, access,
    // corrupt or unavailable cache). Defer that attachment, not every record.
    throw new Error("V3_OFFLINE_CACHE_UNAVAILABLE");
  }
}

/**
 * A real, authenticated V3 runtime, but still OPT-IN and not imported by V2.
 * Its preflight is read-only. The caller must explicitly disable V2 auto-sync
 * before enabling V3 writes; two unrelated sync engines must not run together.
 */
export class V3SyncRuntime {
  constructor(
    private readonly local: IndexedDbRecordRepository,
    private readonly remote: SupabaseV3RecordAdapter,
    private readonly ledger: IndexedDbRevisionLedger,
  ) {}

  /** Authenticated read-only gate. No V3 editing is permitted while the
   * account is still owned by the legacy V2 writer. */
  async writerMode(): Promise<"v2" | "v3"> {
    return this.remote.writerMode();
  }

  async audit(): Promise<ReadOnlySyncAudit> {
    const baseline = await this.ledger.snapshot();
    return auditSyncReadOnly(this.local, this.remote, {
      read: (id) => baseline.get(id),
    }, Date.now());
  }

  async previewFestivalNoteRepair(): Promise<NotePlan> {
    const scope=this.local.scope;
    const epoch=currentStorageEpoch();
    if(currentStorageScope()!==scope)throw Error("账号已切换");
    const rows=await this.readAuthenticatedV3ManifestForQiHub();
    if(currentStorageScope()!==scope||currentStorageEpoch()!==epoch)throw Error("账号已切换");
    return planFestivalNotes(scope,epoch,rows);
  }

  // One explicitly selected, owner-scoped batch. Standard V3 RPC guards
  // the user, revision, and staged media. No admin key and no cash fields.
  async applyFestivalNoteRepair(plan:NotePlan):Promise<NoteResult[]> {
    const scope=this.local.scope;
    const guard=()=>{if(!scope||scope!==plan.scope||currentStorageScope()!==scope||currentStorageEpoch()!==plan.epoch)throw Error("账号已切换");};
    guard();
    if(!plan.fixes.length||plan.fixes.length>25||new Set(plan.fixes.map(f=>f.id)).size!==plan.fixes.length)
      throw Error("请选择 1–25 条不同的记录");
    const original=await this.readAuthenticatedV3ManifestForQiHub();
    const local=await this.local.list();
    const localById=new Map(local.map(r=>[r.id,r]));
    const remoteById=new Map(original.map(r=>[r.record.id,r]));
    // Preflight all items before writing any; never trample an offline edit.
    for(const f of plan.fixes) {
      const row=remoteById.get(f.id), here=localById.get(f.id);
      if(!row||!here||!(await matchesNoteFix(row,f,true))||!recordContentEqual(here,row.record,true)||
          row.record.media.some(m=>m.storagePath&&m.src))
        throw Error("档案已变化，或本机尚未同步。请刷新预览。");
    }
    const touched=new Set<string>();
    for(const f of plan.fixes) {
      guard();
      const row=remoteById.get(f.id)!;
      touched.add(f.id);
      try {
        const committed=await this.remote.compareAndSwapQiHubMetadata({...row.record,note:f.after},row);
        if(!(await matchesNoteFix(committed,f,false)))break;
      } catch {break;} // A lost reply must be reconciled by reading, never retry blind.
    }
    guard();
    const current=await this.readAuthenticatedV3ManifestForQiHub();
    const map=new Map(current.map(row=>[row.record.id,row]));
    const result:NoteResult[]=[];
    const forLocal:EventRecord[]=[];
    for(const f of plan.fixes) {
      const row=map.get(f.id);
      if(touched.has(f.id)&&row&&await matchesNoteFix(row,f,false)){
        result.push({id:f.id,state:"verified",revision:row.serverRevision});
        forLocal.push({...row.record,media:localById.get(f.id)!.media});
      }else result.push({id:f.id,state:touched.has(f.id)?"unverified":"conflict"});
    }
    guard();
    if(forLocal.length){
      // A private browser may run out of IndexedDB quota. Do not discard an
      // independently verified cloud receipt or resubmit that transaction.
      const localDone=new Set<string>();
      try {
        const baseLedger=await this.ledger.snapshot();
        guard();
        const applied=await this.local.applyRemoteIfUnchanged(local,forLocal,{includeMedia:true});
        const accepted=new Set(applied.acceptedIds);
        guard();
        const reconciled=await this.ledger.commitIfUnchanged(baseLedger,await Promise.all(forLocal.filter(r=>accepted.has(r.id))
          .map(async r=>({id:r.id,revision:await recordRevision(r,true)}))));
        for(const id of accepted)if(!reconciled.deferredIds.includes(id))localDone.add(id);
      } catch { /* Local reconciliation may be retried by the normal writer. */ }
      guard();
      for(const r of result) if(r.state==="verified"&&!localDone.has(r.id))r.localSyncPending=true;
    }
    return result;
  }

  /** Shows only private, in-browser conflict metadata. Never writes any record. */
  async review(recordId?:string): Promise<MigrationReview> {
    if(recordId!==undefined&&this.remote.provider==="secure-account"){
      const [here,there,base]=await Promise.all([this.local.byId(recordId),this.remote.readSecureRecord(recordId),this.ledger.snapshotFor(recordId)]);
      if(this.local.scope!==this.remote.accountScope||currentStorageScope()!==this.local.scope)throw Error("V3_ACCOUNT_SESSION_CHANGED");
      return reviewMigrationReadOnly({scope:this.local.scope,list:async()=>here?[here]:[]},{
        accountScope:this.remote.accountScope,provider:this.remote.provider,identity:this.remote.identity,
        includeMedia:this.remote.includeMedia,list:async()=>there?[there]:[]},{read:id=>base.get(id)},recordId,Date.now());
    }
    const baseline = await this.ledger.snapshot();
    return reviewMigrationReadOnly(this.local, this.remote, {
      read: (id) => baseline.get(id),
    }, recordId, Date.now());
  }

  async reviewPage(offset:number):Promise<MigrationReview>{
    if(!Number.isSafeInteger(offset)||offset<0)throw Error("V3_REVIEW_INVALID_OFFSET");
    const baseline=await this.ledger.snapshot();
    return reviewMigrationReadOnly(this.local,this.remote,{read:id=>baseline.get(id)},undefined,Date.now(),offset);
  }

  /** Explicit read-only proof for one no-baseline media conflict. Never use
   * a poster already in a rendering cache, signed URL or role alone as an
   * original-byte comparison. No storage uploads/SQL/record mutations. */
  private async inspectUnbasedMedia(item:MigrationReviewItem){
    const scope=this.local.scope, epoch=currentStorageEpoch();
    const guard=()=>{
      if(this.remote.provider!=="secure-account"||!this.remote.includeMedia||
         this.remote.accountScope!==scope||currentStorageScope()!==scope||
         currentStorageEpoch()!==epoch)throw Error("V3_ACCOUNT_SESSION_CHANGED");
    };
    guard();
    if(item.action!=="unbased-divergence"||item.evidence!=="media"||
       !item.localRevision||!item.remoteRevision||await this.remote.writerMode()!=="v3")
      throw Error("V3_RECORD_REVIEW_STALE");
    const read=async()=>{
      const values=await Promise.all([this.local.byId(item.id),this.remote.readSecureRecord(item.id),this.ledger.snapshotFor(item.id)]);
      guard();return values;
    };
    const [local,cloud,baseline]=await read();
    if(!local||!cloud||baseline.has(item.id)||
      await recordRevision(local,true)!==item.localRevision||
      await recordRevision(cloud.record,true)!==item.remoteRevision)throw Error("V3_RECORD_REVIEW_STALE");
    // Record revisions deliberately ignore transport metadata. Capture exact
    // stored values too: a new inline original with an old Storage path
    // must never sneak into a previously reviewed no-baseline merge.
    const localContent=stableSerialize(local),cloudContent=stableSerialize(cloud.record);
    guard();
    const readPrivate=(asset:EventRecord["media"][number])=>this.remote.readVerifiedOriginalForQiHub(asset);
    const result=await verifyUnbasedMedia(local,cloud.record,async asset=>{
      const inline=await readInlineOriginal(asset);
      guard();
      if(inline)return inline;
      if(!asset.storagePath||/^(?:data:|blob:)/i.test(asset.src??""))throw Error("V3_LOCAL_ORIGINAL_NOT_PROVEN");
      // If a display URL is stored, it must point to this exact immutable
      // private reference; a mutable external URL can denote another image.
      if(asset.src){
        const url=new URL(asset.src);
        const path=decodeURIComponent(url.pathname);
        if(asset.source!=="supabase"||url.protocol!=="https:"||
           !path.endsWith("/storage/v1/object/sign/echo-v3-media-staging/"+asset.storagePath))
          throw Error("V3_LOCAL_ORIGINAL_NOT_PROVEN");
      }
      return readPrivate(asset);
    },readPrivate,guard);
    const requireCurrent=async()=>{
      const [freshLocal,freshCloud,freshBaseline]=await read();
      if(!freshLocal||!freshCloud||freshBaseline.has(item.id)||
        freshCloud.serverRevision!==cloud.serverRevision||
        stableSerialize(freshLocal)!==localContent||stableSerialize(freshCloud.record)!==cloudContent)
        throw Error("V3_RECORD_REVIEW_STALE");
      guard();
    };
    await requireCurrent();
    const receipt:MediaProofReceipt={...result.summary};
    if("proposed" in result){
      const value=stableSerialize({localContent,cloudContent,version:cloud.serverRevision,
        originals:[...result.originals.entries()].sort(([a],[b])=>a.localeCompare(b)),scope,epoch});
      const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
      receipt.proofToken=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
    }
    guard();
    return {result,receipt,local,cloud,baseline,guard,requireCurrent,scope};
  }

  async previewUnbasedMedia(item:MigrationReviewItem):Promise<MediaProofReceipt>{
    // Only an in-memory review token and counts leave this layer, not any
    // image hashes, references, local originals or owner credentials.
    return (await this.inspectUnbasedMedia(item)).receipt;
  }

  /** Explicit second action after byte-proven preview. Recompute the proof
   * and compare exact token; retain original local record before any change.
   * Existing owner-scoped media staging, record CAS and local CAS remain the
   * only write path. A lost receipt is never retried blindly. */
  async mergeVerifiedUnbasedMedia(item:MigrationReviewItem,proofToken:string):Promise<void>{
    const checked=await this.inspectUnbasedMedia(item);
    if(!proofToken||checked.receipt.proofToken!==proofToken)
      throw Error("V3_RECORD_REVIEW_STALE");
    await this.applyVerifiedUnbasedMedia(checked);
  }

  private async applyVerifiedUnbasedMedia(checked:Awaited<ReturnType<V3SyncRuntime["inspectUnbasedMedia"]>>){
    const {result,local,cloud,baseline,guard,requireCurrent,scope}=checked;
    if(!("proposed" in result))throw Error("V3_RECORD_REVIEW_STALE");
    const {saveHistoryRecoveryBackup}=await import("./indexedDb/historyRecoveryBackup");
    await saveHistoryRecoveryBackup(scope,[local]);
    await requireCurrent();
    let verified:CloudRecordEnvelope=cloud;
    if(!result.summary.cloudPreservesAll){
      // Only a lossless union uses the remote CAS. An identical or enriched
      // verified cloud record only needs a local reconciliation.
      const accepted=await this.remote.compareAndSwap(result.proposed,cloud.serverRevision);
      guard();
      const row=await this.remote.readSecureRecord(local.id);guard();
      if(!row||row.serverRevision!==accepted.serverRevision||
         await recordRevision(row.record,true)!==await recordRevision(accepted.record,true)||
         !recordContentEqual(row.record,result.proposed,false)||
         stableSerialize(row.record.mediaTombstones??[])!==stableSerialize(result.proposed.mediaTombstones??[])||
         row.record.media.length!==result.originals.size||new Set(row.record.media.map(a=>a.id)).size!==result.originals.size||
         row.record.media.some(a=>!a.storagePath?.match(/\/([a-f0-9]{64})\.(?:jpg|png|webp|gif|avif)$/)||
           a.storagePath.match(/\/([a-f0-9]{64})\.(?:jpg|png|webp|gif|avif)$/)?.[1]!==result.originals.get(a.id)))
        throw Error("V3_RECORD_READBACK_MISMATCH");
      verified=row;
    }
    const next=await this.remote.prepareIncoming(verified.record);guard();
    const newest=await this.remote.readSecureRecord(local.id);guard();
    const now=await this.local.byId(local.id);
    if(!now||stableSerialize(now)!==stableSerialize(local)||
       !newest||newest.serverRevision!==verified.serverRevision||
       stableSerialize(newest.record)!==stableSerialize(verified.record)||
       (await this.ledger.snapshotFor(local.id)).has(local.id))
      throw Error("V3_RECORD_REVIEW_STALE");
    // If a local writer changed anything during the cloud operation, leave
    // that newer local record alone; cloud already contains the full union.
    await this.local.saveExactIfUnchanged(next,local);guard();
    const expected=await recordRevision(next,true),saved=await this.local.byId(local.id);
    if(!saved||await recordRevision(saved,true)!==expected)throw Error("V3_RECORD_READBACK_MISMATCH");
    const acknowledged=await this.ledger.commitIfUnchanged(baseline,[{id:local.id,revision:expected}]);guard();
    if(acknowledged.deferredIds.length)throw Error("V3_RECORD_REVIEW_STALE");
    return {uploaded:!result.summary.cloudPreservesAll};
  }

  // In-memory cooldown only; never persist a private revision/fingerprint in logs.
  private readonly proofAttempts=new Map<string,number>();
  private async reconcileUnbasedOriginals(run:SyncRunResult){
    const scope=this.local.scope,epoch=currentStorageEpoch();
    const check=()=>{
      if(currentStorageScope()!==scope||currentStorageEpoch()!==epoch||this.remote.accountScope!==scope)
        throw Error("V3_ACCOUNT_SESSION_CHANGED");
    };
    let attempts=0;
    const completed=new Set<string>();
    const now=Date.now();
    for(const [key,when] of this.proofAttempts)if(now-when>=15*60_000)this.proofAttempts.delete(key);
    for(const item of run.reviews){
      if(attempts>=3)break;
      check();
      if(item.action!=="unbased-divergence"||item.local.deletedAt||item.remote.deletedAt||
         !item.local.media.length&&!item.remote.media.length||
         stableSerialize(semanticSyncFields(item.local,false))!==stableSerialize(semanticSyncFields(item.remote,false)))continue;
      const [localRevision,remoteRevision]=await Promise.all([recordRevision(item.local,true),recordRevision(item.remote,true)]);
      const key=stableSerialize([item.recordId,localRevision,remoteRevision]);
      if(this.proofAttempts.has(key))continue;
      this.proofAttempts.set(key,now);attempts++;
      try{
        const checked=await this.inspectUnbasedMedia({id:item.recordId,title:item.local.title,
          action:"unbased-divergence",evidence:"media",localPresent:true,remotePresent:true,
          differingFields:["media"],localRevision,remoteRevision});
        if(checked.receipt.state!=="verified")continue;
        check();
        const repaired=await this.applyVerifiedUnbasedMedia(checked);
        check();completed.add(item.recordId);
        if(repaired.uploaded)run.uploadedIds.push(item.recordId);
        run.downloadedIds.push(item.recordId);
        this.proofAttempts.delete(key);
      }catch{
        // A stale receipt, unavailable original or local quota cannot justify
        // selecting either side; preserve both. A changed owner aborts.
        check();
      }
    }
    run.reviews=run.reviews.filter(item=>!completed.has(item.recordId));
    if(completed.size)run.activity=run.reviews.length?{type:"conflict",count:run.reviews.length}:
      {type:"transferred",direction:"pull",changedRecords:run.downloadedIds.length};
    return run;
  }

  async recoverCloudHistory(selected:readonly import("../core/application/recoverUnbasedHistory").HistoryApproval[]){
    if(await this.remote.writerMode()!=="v3")throw Error("V3_HISTORY_RECOVERY_UNAVAILABLE");
    const {recoverUnbasedHistory}=await import("../core/application/recoverUnbasedHistory");
    const {saveHistoryRecoveryBackup}=await import("./indexedDb/historyRecoveryBackup");
    const scope=this.local.scope;
    return recoverUnbasedHistory(this.local,this.remote,this.ledger,selected,
      records=>saveHistoryRecoveryBackup(scope,records),
      ()=>{if(currentStorageScope()!==scope)throw Error("V3_ACCOUNT_SESSION_CHANGED");});
  }

  private verifyImportCleanupScope(){
    if(this.remote.provider!=="secure-account"||this.local.scope!==currentStorageScope())
      throw Error("V3_ACCOUNT_SESSION_CHANGED");
  }

  async previewHistoricalImportCleanup(){
    this.verifyImportCleanupScope();
    if(await this.remote.writerMode()!=="v3")throw Error("V3_ACCOUNT_SESSION_CHANGED");
    return previewImportInstructions(this.local,()=>this.remote.listMetadataOnly(),()=>this.verifyImportCleanupScope());
  }

  async cleanHistoricalImports(approved:readonly ImportInstructionApproval[]){
    this.verifyImportCleanupScope();
    if(await this.remote.writerMode()!=="v3")throw Error("V3_ACCOUNT_SESSION_CHANGED");
    const baseline=await this.ledger.snapshot();
    return cleanImportInstructions(this.local,()=>this.remote.listMetadataOnly(),
      (next,before)=>this.remote.compareAndSwapQiHubMetadata(next,before),
      async record=>!(await this.ledger.commitIfUnchanged(baseline,[{id:record.id,revision:await recordRevision(record)}])).deferredIds.length,
      approved,()=>this.verifyImportCleanupScope());
  }

  async previewTitleCleanup(){
    const scope=currentStorageScope(),epoch=currentStorageEpoch();
    const guard=()=>{this.verifyImportCleanupScope();if(currentStorageScope()!==scope||currentStorageEpoch()!==epoch)throw Error("V3_ACCOUNT_SESSION_CHANGED");};
    guard();
    if(await this.remote.writerMode()!=="v3")throw Error("V3_ACCOUNT_SESSION_CHANGED");
    const result=await previewImportInstructions(this.local,()=>this.remote.listMetadataOnly(),guard,{
      eligible:row=>displayConcertTitle(row.title,row.city)!==row.title,
      rewrite:row=>({...row,title:displayConcertTitle(row.title,row.city),updatedAt:new Date().toISOString()}),
      preview:row=>({beforeTitle:row.title,afterTitle:displayConcertTitle(row.title,row.city)}),
    });
    return {scope,epoch,...result};
  }
  async applyTitleCleanup(plan:Awaited<ReturnType<V3SyncRuntime["previewTitleCleanup"]>>){
    const guard=()=>{this.verifyImportCleanupScope();if(currentStorageScope()!==plan.scope||currentStorageEpoch()!==plan.epoch)throw Error("V3_ACCOUNT_SESSION_CHANGED");};
    guard();
    if(await this.remote.writerMode()!=="v3")throw Error("V3_ACCOUNT_SESSION_CHANGED");
    const baseline=await this.ledger.snapshot();
    return cleanImportInstructions(this.local,()=>this.remote.listMetadataOnly(),
      (next,before)=>this.remote.compareAndSwapQiHubMetadata(next,before),
      async record=>!(await this.ledger.commitIfUnchanged(baseline,[{id:record.id,revision:await recordRevision(record)}])).deferredIds.length,
      plan.approvals,guard,{
        eligible:row=>displayConcertTitle(row.title,row.city)!==row.title,
        rewrite:row=>({...row,title:displayConcertTitle(row.title,row.city),updatedAt:new Date().toISOString()}),
      });
  }

  async previewConcertMediaRepair(raw:string){
    const scope=currentStorageScope(),epoch=currentStorageEpoch();
    const guard=()=>{this.verifyImportCleanupScope();if(currentStorageScope()!==scope||currentStorageEpoch()!==epoch)throw Error("V3_ACCOUNT_SESSION_CHANGED");};
    guard();
    if(await this.remote.writerMode()!=="v3")throw Error("V3_ACCOUNT_SESSION_CHANGED");
    const patches=await parseConcertMediaRepair(raw);
    const plan=await previewConcertMediaRepair(this.local,()=>this.remote.listMetadataOnly(),patches,guard);
    return {scope,epoch,...plan};
  }

  async applyConcertMediaRepair(plan:Awaited<ReturnType<V3SyncRuntime["previewConcertMediaRepair"]>>,leaseGuard=()=>{}){
    const guard=()=>{leaseGuard();this.verifyImportCleanupScope();if(currentStorageScope()!==plan.scope||currentStorageEpoch()!==plan.epoch)throw Error("V3_ACCOUNT_SESSION_CHANGED");};
    guard();
    if(await this.remote.writerMode()!=="v3")throw Error("V3_ACCOUNT_SESSION_CHANGED");
    // Revalidate the selected private input before the first call.
    await parseConcertMediaRepair(JSON.stringify({schema:"live-memory-media-repair-v1",patches:plan.approvals.map(a=>a.patch)}));
    const baseline=await this.ledger.snapshot();
    return applyConcertMediaRepair(this.local,()=>this.remote.listMetadataOnly(),
      (next,previous,assetsChanged)=>{guard();return assetsChanged?this.remote.compareAndSwap(next,previous.serverRevision):this.remote.compareAndSwapQiHubMetadata(next,previous);},
      async record=>!(await this.ledger.commitIfUnchanged(baseline,[{id:record.id,revision:await recordRevision(record)}])).deferredIds.length,
      plan,guard);
  }

  async runQueuedConcertRepair(){
    const scope=this.local.scope,epoch=currentStorageEpoch();
    const guard=()=>{this.verifyImportCleanupScope();if(currentStorageScope()!==scope||currentStorageEpoch()!==epoch)throw Error("V3_ACCOUNT_SESSION_CHANGED");};
    guard();if(await this.remote.writerMode()!=="v3")return null;guard();
    const account=getAccountClient();
    let sessionFence:string|undefined;
    try {
      // Verify the current Auth claims via the official client. Keep only a
      // digest of the owner/session ID; never read or persist the token itself.
      const {data,error}=await account.auth.getClaims();
      guard();
      const sid=data?.claims?.session_id;
      if(!error&&data?.claims?.sub===scope&&typeof sid==="string"&&/^[0-9a-f-]{36}$/i.test(sid)){
        const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(scope+":"+sid));
        sessionFence=[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,"0")).join("");
      }
    }catch{/* No verified session fence: do not persist resume metadata. */}
    guard();
    return runQueuedConcertRepair(scope,async args=>{
      guard();
      const {data,error}=await account.rpc("live_memory_concert_repair_queue_v1",args);
      guard();
      // A frontend staged before its additive migration remains compatible.
      if(error){if(args.p_action==="claim"&&error.code==="PGRST202")return null;throw Error("REPAIR_QUEUE_UNAVAILABLE");}
      return data;
    },guard,raw=>this.previewConcertMediaRepair(raw),(plan,lease)=>this.applyConcertMediaRepair(plan,lease),sessionFence);
  }

  async acceptRecordCloudVersion(item:MigrationReviewItem){
    const {id,localRevision,remoteRevision}=item;
    if(!localRevision||!remoteRevision)throw Error("V3_RECORD_REVIEW_STALE");
    await this.resolveRecordConflict(id,"cloud",localRevision,remoteRevision);
    return "updated" as const;
  }

  /** A deliberate per-record choice, fenced by the exact content the user saw. */
  async resolveRecordConflict(id:string,choice:"local"|"cloud",expectedLocal:string,expectedCloud:string,backupLocal=false):Promise<void>{
    if(this.remote.provider!=="secure-account"||await this.remote.writerMode()!=="v3"||currentStorageScope()!==this.local.scope)throw Error("当前账号无法修改云端档案");
    const [baseline,here,there]=await Promise.all([this.ledger.snapshotFor(id),this.local.byId(id),this.remote.readSecureRecord(id)]);
    if(!here||!there||await recordRevision(here,true)!==expectedLocal||await recordRevision(there.record,true)!==expectedCloud)throw Error("档案已变化，请重新读取差异后选择");
    if(currentStorageScope()!==this.local.scope)throw Error("账号已切换");
    let accepted:CloudRecordEnvelope=there;
    if(choice==="local"){
      const current=await this.local.byId(id);
      if(!current||await recordRevision(current,true)!==expectedLocal)throw Error("本机档案已变化，请重新读取");
      accepted=await this.remote.compareAndSwap(here,there.serverRevision);
    }else{
      accepted={...there,record:await this.remote.prepareIncoming(there.record)};
      if(backupLocal){
        const {saveHistoryRecoveryBackup}=await import("./indexedDb/historyRecoveryBackup");
        await saveHistoryRecoveryBackup(this.local.scope,[here]);
      }
      const current=await this.remote.readSecureRecord(id);
      if(!current||current.serverRevision!==there.serverRevision||await recordRevision(current.record,true)!==expectedCloud)throw Error("云端档案已变化，请重新读取");
    }
    await this.local.saveIfUnchanged(accepted.record,here);
    const expected=await recordRevision(accepted.record,true);
    const saved=await this.local.byId(id);
    if(!saved||await recordRevision(saved,true)!==expected)throw Error("V3_RECORD_READBACK_MISMATCH");
    const result=await this.ledger.commitIfUnchanged(baseline,[{id,revision:expected}]);
    if(result.deferredIds.length)throw Error("同步记录已变化，请刷新确认结果");
  }

  /** Full personal cloud inventory for an explicit, user-downloaded
   * migration backup. Read-only even while the server is still in V2 mode.
   * Account text backups cannot stand in for recoverable private images. */
  async readPersonalCloudForPortableBackup(): Promise<CloudRecordEnvelope[]> {
    if (this.remote.provider !== "personal" || !this.remote.includeMedia) {
      throw new Error("V3_COMPLETE_BACKUP_REQUIRES_PERSONAL_CLOUD");
    }
    return this.remote.list();
  }

  async readAccountCloudForPortableBackup(): Promise<CloudRecordEnvelope[]> {
    if (this.remote.provider !== "secure-account" || !this.remote.includeMedia || await this.remote.writerMode() !== "v3") {
      throw new Error("账号云端尚未完成写入身份核验");
    }
    return this.remote.list();
  }

  /** QiHub Android metadata-only read of the exact authenticated V3 account.
   * Preserves server CAS revisions and private Storage *references* without
   * copying any media bytes or revealing the Supabase session credential. */
  async readAuthenticatedV3ManifestForQiHub(): Promise<CloudRecordEnvelope[]> {
    if (this.remote.provider !== "secure-account" ||
        await this.remote.writerMode() !== "v3") {
      throw new Error("QIHUB_V3_AUTHENTICATED_CUTOVER_REQUIRED");
    }
    return this.remote.listMetadataOnly();
  }

  async readAuthenticatedV3OriginalForQiHub(
    recordId: string, assetId: string, revision: number,
  ): Promise<Blob> {
    if(this.remote.provider!=="secure-account" ||
       await this.remote.writerMode()!=="v3"){
      throw Error("QIHUB_V3_AUTHENTICATED_CUTOVER_REQUIRED");
    }
    const rows=await this.remote.listMetadataOnly();
    const row=rows.find(item=>item.record.id===recordId);
    if(!row||Number(row.serverRevision)!==revision){
      throw Error("QIHUB_V3_MEDIA_RECORD_REVISION_CHANGED");
    }
    const asset=row.record.media.find(item=>item.id===assetId);
    if(!asset||asset.recordId!==recordId||!asset.storagePath){
      throw Error("QIHUB_V3_ORIGINAL_REFERENCE_MISSING");
    }
    return this.remote.readVerifiedOriginalForQiHub(asset);
  }

  /** Explicit QiHub native event editor. The authenticated source app owns
   * the cloud CAS, local archive and acknowledged synchronization baseline.
   * Editing a cloud row with unsynced local changes is refused before RPC.
   */
  async mutateQiHubMemory(command: QiHubMemoryCommand) {
    if (this.remote.provider !== "secure-account" ||
        await this.remote.writerMode() !== "v3") {
      throw Error("QIHUB_MEMORY_V3_WRITER_NOT_ACTIVE");
    }
    if (!["create", "update", "trash", "restore"].includes(command.operation)) {
      throw Error("QIHUB_MEMORY_INVALID_OPERATION");
    }
    const originalRemote = await this.remote.listMetadataOnly();
    const beforeLocal = await this.local.list();
    const previous = command.id
      ? originalRemote.find(item => item.record.id === command.id)
      : undefined;
    const isCreate = command.operation === "create";
    if (isCreate ? Boolean(command.id || command.expectedRevision !== undefined) :
        (!previous || !Number.isSafeInteger(command.expectedRevision) ||
         command.expectedRevision !== Number(previous.serverRevision))) {
      throw Error("QIHUB_MEMORY_REVISION_CHANGED");
    }
    if (!isCreate && previous) {
      const localRecord=beforeLocal.find(item => item.id === previous.record.id);
      // Editing must not overwrite an unsynced edit kept in the original
      // browser. A freshly signed-in origin should recover first.
      if (!localRecord || !recordContentEqual(localRecord, previous.record, true)) {
        throw Error("QIHUB_MEMORY_LOCAL_CLOUD_DIVERGED");
      }
    }
    const now = new Date().toISOString();
    let next = isCreate
      ? blankRecord() : {...previous!.record};
    if (isCreate || command.operation === "update") {
      next = composeQiHubMemoryRecord(next, command.fields ?? {});
    }
    if (command.operation === "trash") {
      if (next.deletedAt) throw Error("QIHUB_MEMORY_ALREADY_TRASHED");
      next = {...next, deletedAt:now};
    } else if (command.operation === "restore") {
      if (!next.deletedAt) throw Error("QIHUB_MEMORY_NOT_TRASHED");
      const {deletedAt: _deletedAt, ...restored}=next;
      next=restored;
    }
    next={...next,updatedAt:now};
    const committed=await this.remote.compareAndSwapQiHubMetadata(next,previous ?? null);
    // The source local media URLs/cache remain untouched; the CAS returned
    // the same immutable private media references.
    const localBefore=beforeLocal.find(item=>item.id===committed.record.id);
    const localRecord={...committed.record,
      media:localBefore?.media ?? committed.record.media};
    let localUpdated=false;
    try {
      const applied=await this.local.applyRemoteIfUnchanged(
        beforeLocal,[localRecord],{includeMedia:true},
      );
      localUpdated=applied.acceptedIds.includes(committed.record.id);
      if (localUpdated) {
        const ledgerBefore=await this.ledger.snapshot();
        await this.ledger.commitIfUnchanged(ledgerBefore,[{
          id:committed.record.id,
          revision:await recordRevision(committed.record,true),
        }]);
      }
    } catch {
      // The cloud row already committed. A local persistence problem must
      // never turn a successful cloud write into an ambiguous "failed" ACK.
      localUpdated=false;
    }
    return {committed,localUpdated};
  }

  /** Metadata-only V2 adoption: never transfers, edits or removes an archive. */
  async bootstrapMatchingHistory(): Promise<BaselineBootstrapReport> {
    return bootstrapEquivalentBaselines(this.local, this.remote, this.ledger);
  }

  /**
   * A signed-in, already-activated V3 account may automatically re-home the
   * SAME V2 browser's old image paths. No user export, no cloud write.
   * Any divergent local edit, missing media or concurrent mutation aborts.
   */
  async adoptMatchingLegacyBrowserHistory():Promise<number>{
    if(this.remote.provider!=="secure-account" ||
       await this.remote.writerMode()!=="v3"){
      throw Error("V3_ADOPTION_AUTHENTICATED_CUTOVER_REQUIRED");
    }
    // Once this browser has acknowledged V3 revisions, ordinary additions
    // and edits belong to the revision ledger, not the one-time V2 migration.
    // Repeating the strict legacy inventory comparison on every refresh
    // creates false migration failures for normal V3 changes.
    const baseline=await this.ledger.snapshot();
    const local=await this.local.list();
    if(!local.length)return 0; // A completely fresh browser uses first-device pull.
    const first=await this.remote.listForSync();
    let initial;
    try{if(baseline.size)throw Error("CHECK_UNACKNOWLEDGED_ONLY");initial=inspectLegacyV3Adoption(local,first.map(item=>item.record));}
    catch{
      // A newly added event must not prevent unrelated matching records from
      // adopting their verified cloud media references. Check each ID alone.
      const byId=new Map(local.map(row=>[row.id,row]));
      const candidates=first.filter(item=>{
        const here=byId.get(item.record.id);
        if(!here||baseline.has(here.id))return false;
        try{return inspectLegacyV3Adoption([here],[item.record]).changed>0;}catch{return false;}
      });
      const verified:EventRecord[]=[];
      for(const item of candidates){
        try{await this.remote.prepareIncoming(item.record);verified.push(item.record);}catch{/* keep the local record untouched */}
      }
      const again=new Map((await this.remote.listForSync()).map(item=>[item.record.id,item]));
      const before=new Map(candidates.map(item=>[item.record.id,item]));
      const currentBaseline=await this.ledger.snapshot();
      const stable=verified.filter(row=>{
        const a=before.get(row.id),b=again.get(row.id);
        return !currentBaseline.has(row.id)&&a&&b&&a.serverRevision===b.serverRevision&&recordContentEqual(a.record,b.record,true);
      });
      const applied=await this.local.applyRemoteIfUnchanged(local,stable,{includeMedia:true});
      await this.bootstrapMatchingHistory();
      return applied.acceptedIds.length;
    }
    if(!initial.changed){
      await this.bootstrapMatchingHistory();
      return 0;
    }
    // Every first-party original must be successfully fetched to the offline
    // media cache BEFORE updating a single local record reference.
    for(const item of first)await this.remote.prepareIncoming(item.record);
    const second=await this.remote.listForSync();
    if(first.length!==second.length)throw Error("V3_ADOPTION_CLOUD_CHANGED");
    for(let i=0;i<first.length;i++){
      const a=first[i],b=second[i];
      if(a.record.id!==b.record.id || a.serverRevision!==b.serverRevision ||
         await recordRevision(a.record,true)!==await recordRevision(b.record,true)){
        throw Error("V3_ADOPTION_CLOUD_CHANGED");
      }
    }
    inspectLegacyV3Adoption(local,second.map(item=>item.record));
    const adopted=await this.local.adoptVerifiedCloudTransport(local,second.map(item=>item.record));
    await this.bootstrapMatchingHistory();
    return adopted.changed;
  }

  async synchronize(options: {
    /** Required: the existing V2 timer/handlers were disabled by the caller. */
    v2AutoSyncDisabled: true;
    /** Explicit opt-in only for first-time one-sided records. */
    initialTransferApproved?: boolean;
    /** First-run recovery only: never publish or replace an existing device row. */
    restoreMissingOnly?: true;
    /** The signed-in account has enabled automatic synchronization. */
    ongoingAutoSync?: true;
    onPhase?: (phase: SyncPhase) => void;
  }): Promise<SyncRunResult> {
    if (options?.v2AutoSyncDisabled !== true) {
      throw new Error("V3 sync cannot run concurrently with the V2 automatic sync engine");
    }
    options.onPhase?.("account");
    // The server, not the caller, decides whether V2 clients are fenced.
    if (await this.remote.writerMode() !== "v3") {
      throw new Error("V3_SERVER_CUTOVER_NOT_ACTIVE: Existing V2 clients may still overwrite cloud records");
    }
    const secureAccount=this.remote.provider==="secure-account";
    const automatic=options.ongoingAutoSync===true&&secureAccount;
    if(!secureAccount){
      const review=await this.audit();
      if(review.requiresMigrationReview){
        throw new Error("V3_SYNC_MIGRATION_REVIEW_REQUIRED: Existing local and remote versions differ");
      }
      const oneSided=review.actions["pull-new"]+review.actions["push-new"];
      if(oneSided>0&&!options.initialTransferApproved){
        throw new Error("V3_INITIAL_TRANSFER_APPROVAL_REQUIRED: Confirm records before first transfer");
      }
    }
    const run=await synchronizeWithLedger(this.local, this.remote, this.ledger, {
      onPhase:options.onPhase,
      webClock:Date.now(),
      restoreMissingOnly: options.restoreMissingOnly,
      newRecordPolicy: options.restoreMissingOnly ? "pull-only" : options.initialTransferApproved || automatic ? "both" : "none",
    });
    // The normal authenticated V3 writer can establish a missing media-only
    // baseline by original-byte proof. Recovery-only mode remains pull-new.
    if(secureAccount&&this.remote.includeMedia&&!options.restoreMissingOnly)
      return this.reconcileUnbasedOriginals(run);
    return run;
  }
}

export async function createV3SyncRuntime(
  settings: AppSettings,
  provider: "personal" | "account" | "secure-account",
): Promise<V3SyncRuntime> {
  const scope = currentStorageScope();
  if (!scope.trim()) throw new Error("An authenticated and scoped local archive is required");

  let client: V3RpcClient;
  let identity: string;
  let mediaTransport: V3MediaTransport | undefined;
  let assertIdentity: () => Promise<void>;
  if (provider === "account" || provider === "secure-account") {
    const account = getAccountClient();
    const { data, error } = await account.auth.getUser();
    if (error || !data.user?.id) throw new Error("Sign in before preparing V3 account synchronization");
    if (currentStorageScope() !== scope || scope !== data.user.id.toLowerCase()) {
      throw new Error("Authenticated user and active storage account do not match");
    }
    const openingUser = data.user.id.toLowerCase();
    identity = (import.meta.env.VITE_ACCOUNT_SUPABASE_URL || "").trim().toLowerCase() +
      "|user:" + openingUser + (provider === "secure-account" ? "|full-media" : "");
    client = account as unknown as V3RpcClient;
    assertIdentity = async () => {
      if (currentStorageScope() !== scope) throw new Error("V3_ACCOUNT_SESSION_CHANGED");
      const { data: checked, error: checkError } = await account.auth.getUser();
      if (checkError || checked.user?.id.toLowerCase() !== openingUser || currentStorageScope() !== scope) {
        throw new Error("V3_ACCOUNT_SESSION_CHANGED");
      }
    };
    if (provider === "secure-account") {
      // Unlike the historical text-only account backup, full-media V3 uses
      // account JWT Storage and CAS without any leaked personal ownerKey.
      mediaTransport = new SupabaseV3AccountMediaTransport(
        account as unknown as V3MediaStorageClient,
        openingUser,
        () => {
          if (currentStorageScope() !== scope) throw new Error("V3_ACCOUNT_SESSION_CHANGED");
        },
        (asset) => resolveMediaSource(asset,true),
        (asset,blob) => verifyAccountMediaCache(() => persistVerifiedOfflineMedia(asset,blob)),
        (asset) => verifyAccountMediaCache(() => hasVerifiedOfflineMedia(asset)),
      );
    }
  } else {
    const endpoint = settings.supabase.url.trim().replace(/\/+$/, "").toLowerCase();
    const owner = settings.supabase.ownerKey?.trim() || "";
    if (!/^https:\/\//.test(endpoint) || !/^[a-f0-9]{64}$/.test(owner)) {
      throw new Error("A configured secure personal cloud and owner key are required for V3");
    }
    const personal = makeSupabaseClient(settings);
    client = personal as unknown as V3RpcClient;
    identity = endpoint + "|owner:" + owner;
    assertIdentity = async () => {
      if (currentStorageScope() !== scope ||
          settings.supabase.ownerKey?.trim() !== owner ||
          settings.supabase.url.trim().replace(/\/+$/, "").toLowerCase() !== endpoint) {
        throw new Error("V3_PERSONAL_SCOPE_CHANGED");
      }
    };
    // V3 is always a full-media personal cloud. Never inherit the V2
    // mediaBucket setting: the legacy echo-media bucket is publicly readable.
    // This dedicated private bucket must pass security review before cutover.
    mediaTransport = new SupabaseV3MediaTransport(
      personal as unknown as V3MediaStorageClient,
      V3_PRIVATE_MEDIA_BUCKET,
      owner,
      () => {
        if (currentStorageScope() !== scope) {
          throw new Error("V3_MEDIA_ACCOUNT_CHANGED");
        }
      },
      (asset) => resolveMediaSource(asset, true),
      settings.supabase.mediaBucket, // legacy V2 SOURCE only; never a V3 upload target
      (asset, blob) => persistVerifiedOfflineMedia(asset, blob),
      (asset) => hasVerifiedOfflineMedia(asset),
    );
  }

  if (currentStorageScope() !== scope) throw new Error("Account switched during V3 runtime construction");
  const local = new IndexedDbRecordRepository(scope);
  const remote = new SupabaseV3RecordAdapter(client, provider, identity, scope, mediaTransport, assertIdentity);
  const ledger = await IndexedDbRevisionLedger.create(scope, provider, identity);
  return new V3SyncRuntime(local, remote, ledger);
}
