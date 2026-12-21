/**
 * Explicit three-way decisions. Only different changes since a shared
 * acknowledged revision prove concurrent edits. The authenticated Web
 * caller may opt into a cautious elapsed-time rule for choosing a version.
 */
export type RecordSyncAction =
  | "unchanged"
  | "push-new"
  | "pull-new"
  | "push"
  | "pull"
  | "conflict"
  | "unbased-divergence"
  | "defer-absence";

export interface RecordSyncInput {
  localRevision?: string;
  remoteRevision?: string;
  /** Last successfully acknowledged *remote* revision for this scope/provider/id. */
  acknowledgedRevision?: string;
  editClock?: {local?:string;remote?:string;now:number};
  /** Authenticated cloud has only added originals or filled missing image facts. */
  cloudMediaEnrichment?: boolean;
}

export interface RecordSyncDecision {
  action: RecordSyncAction;
  needsUserReview: boolean;
  reason: string;
}

const EDIT_GAP_US=5*60_000_000;
export function webEditClock(provider:string,local?:{updatedAt:string;createdAt:string;deletedAt?:string},remote?:{updatedAt:string;createdAt:string;deletedAt?:string},now?:number){
  if(provider!=="secure-account"||!local||!remote||now===undefined||local.deletedAt!==remote.deletedAt)return undefined;
  if(Date.parse(local.updatedAt)<Date.parse(local.createdAt)||Date.parse(remote.updatedAt)<Date.parse(remote.createdAt))return undefined;
  return {local:local.updatedAt,remote:remote.updatedAt,now};
}
function validEditClock(value:string|undefined,now:number){
  if(typeof value!=="string")return undefined;
  const match=value?.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(Z|[+-]\d\d:\d\d)$/);
  if(!value||!match)return undefined;
  const [,wall,fraction="",zone]=match;
  const hours=zone==="Z"?0:Number(zone.slice(1,3)),minutes=zone==="Z"?0:Number(zone.slice(4,6));
  if(hours>14||minutes>59||(hours===14&&minutes!==0)||zone==="-00:00")return undefined;
  const offset=(zone.startsWith("-")?-1:1)*(hours*60+minutes)*60_000;
  const time=Date.parse(value);
  if(!Number.isFinite(now)||!Number.isFinite(time)||time<Date.UTC(2000,0,1)||time>now||new Date(time+offset).toISOString().slice(0,19)!==wall)return undefined;
  const micros=Math.floor(time/1000)*1_000_000+Number(fraction.padEnd(6,"0"));
  return micros<=now*1000?micros:undefined;
}

export function trustedEditGap(editClock:RecordSyncInput["editClock"]){
  const localTime=editClock&&validEditClock(editClock.local,editClock.now);
  const remoteTime=editClock&&validEditClock(editClock.remote,editClock.now);
  return localTime!==undefined&&remoteTime!==undefined ? remoteTime-localTime : undefined;
}

/** A phone-added original can round-trip with a text edit if it demonstrably
 * postdates the browser edit and existed by the phone edit. Same server/record
 * identity and immutable local references are checked by the caller. */
export function newCloudOriginalWindow(local:string,remote:string,now:number){
  const lo=validEditClock(local,now),hi=validEditClock(remote,now);
  return (created:string)=>{
    const stamp=validEditClock(created,now);
    return lo!==undefined&&hi!==undefined&&stamp!==undefined&&hi-lo>EDIT_GAP_US&&lo<stamp&&stamp<=hi;
  };
}

export function decideRecordSync({
  localRevision: local,
  remoteRevision: remote,
  acknowledgedRevision: base,
  editClock,
  cloudMediaEnrichment,
}: RecordSyncInput): RecordSyncDecision {
  if (!local && !remote) return { action: "unchanged", needsUserReview: false, reason: "no-record" };
  // Known history + a missing side may indicate a local deletion or an
  // incomplete remote listing. Neither can be safely turned into resurrection.
  if (local && !remote) return base
    ? { action: "defer-absence", needsUserReview: false, reason: "remote-absence-requires-tombstone-reconciliation" }
    : { action: "push-new", needsUserReview: false, reason: "missing-on-remote" };
  if (!local && remote) return base
    ? { action: "defer-absence", needsUserReview: false, reason: "local-absence-requires-tombstone-reconciliation" }
    : { action: "pull-new", needsUserReview: false, reason: "missing-on-device" };
  if (local === remote) return { action: "unchanged", needsUserReview: false, reason: "semantically-identical" };
  if(cloudMediaEnrichment&&(!base||local===base))
    return {action:"pull",needsUserReview:false,reason:"cloud-media-enrichment"};

  // Missing history is not proof of concurrent edits and never allows
  // guessing that a local version should be uploaded.
  const gap=trustedEditGap(editClock)??0;
  if(!base&&gap>EDIT_GAP_US)return {action:"pull",needsUserReview:false,reason:"cloud-edit-clearly-newer-no-baseline"};
  if (!base) return { action: "unbased-divergence", needsUserReview: true, reason: "baseline-migration-required" };

  const changedHere = local !== base;
  const changedThere = remote !== base;
  if (changedHere && !changedThere) {
    return { action: "push", needsUserReview: false, reason: "local-only-change" };
  }
  if (!changedHere && changedThere) {
    return { action: "pull", needsUserReview: false, reason: "remote-only-change" };
  }
  if (changedHere && changedThere) {
    if(gap>EDIT_GAP_US)return {action:"pull",needsUserReview:false,reason:"cloud-edit-clearly-newer"};
    if(gap< -EDIT_GAP_US)return {action:"push",needsUserReview:false,reason:"local-edit-clearly-newer"};
    return { action: "conflict", needsUserReview: true, reason: "independent-changes-since-common-base" };
  }
  // Defensive fallback: equality is handled first.
  return { action: "unchanged", needsUserReview: false, reason: "matched-base" };
}

export type SyncActivity =
  | { type: "idle" | "checking" | "connected" }
  | { type: "transferred"; direction: "push" | "pull"; changedRecords: number }
  | { type: "conflict"; count: number }
  | { type: "offline" | "error"; message: string };

export type SyncPresentation = {
  surface: "silent" | "status-center" | "attention";
  label: string;
};

/** Normal reconnects and repeated checks never move the archive layout. */
export function presentSyncActivity(activity: SyncActivity): SyncPresentation {
  switch (activity.type) {
    case "idle": return { surface: "silent", label: "已保存" };
    case "checking": return { surface: "status-center", label: "正在检查更新" };
    case "connected": return { surface: "silent", label: "云端连接正常" };
    case "transferred":
      return activity.changedRecords > 0
        ? { surface: "status-center", label: activity.direction === "pull" ? "已合并其他设备更新" : "已同步本机修改" }
        : { surface: "silent", label: "已是最新" };
    case "conflict":
      return activity.count > 0
        ? { surface: "attention", label: activity.count + " 条真正的并发修改需要处理" }
        : { surface: "silent", label: "没有同步冲突" };
    case "offline": return { surface: "status-center", label: activity.message };
    case "error": return { surface: "attention", label: activity.message };
  }
}
