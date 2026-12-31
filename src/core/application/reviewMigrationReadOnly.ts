import type { EventRecord } from "../../domain";
import type { RecordRepository } from "../ports/RecordRepository";
import type { CloudRecordAdapter } from "../ports/CloudRecordAdapter";
import type { RevisionBaselineStore } from "../sync/baselines";
import { canonicalRecord, recordRevision, canUseWebEditClock, isCloudMediaEnrichment, stableSerialize, safeReconcileRecord, semanticSyncFields } from "../sync/revision";
import { decideRecordSync, trustedEditGap, webEditClock, newCloudOriginalWindow, type RecordSyncAction } from "../sync/policy";

/** Private in-browser inspection, never a public analytics or server log. */
export interface MigrationReviewItem {
  id: string;
  title: string;
  action: Exclude<RecordSyncAction, "unchanged">;
  reason?: string;
  evidence?: "media" | "deletion" | "near" | "local-newer" | "clock-unknown";
  localPresent: boolean;
  remotePresent: boolean;
  /** Field NAMES only: never serialized field contents or media bytes. */
  differingFields: string[];
  differences?: {field:string;local:string;cloud:string}[];
  localRevision?: string;
  remoteRevision?: string;
  localModifiedAt?: string;
  remoteModifiedAt?: string;
}
export interface MigrationReview {
  total: number;
  displayed: number;
  truncated: boolean;
  items: MigrationReviewItem[];
}

const MAX_ITEMS = 100;

function indexRecords<T>(records: T[], identify: (row: T) => string): Map<string, T> {
  const result = new Map<string, T>();
  for (const item of records) {
    const id = identify(item);
    if (!id || result.has(id)) throw new Error("V3_REVIEW_INVALID_INVENTORY");
    result.set(id, item);
  }
  return result;
}

function differenceNames(local: EventRecord, remote: EventRecord, media: boolean): string[] {
  const a = semanticSyncFields(local, media) as Record<string, unknown>;
  const b = semanticSyncFields(remote, media) as Record<string, unknown>;
  const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return fields
    .filter((field) => stableSerialize(a[field]) !== stableSerialize(b[field]))
    .slice(0, 16);
}

// Only display human-readable field values in the authenticated browser.
// Never display signed URLs, storage paths, raw media bytes or credentials.
function displayValue(record:EventRecord,field:string):string{
  if(field==="media")return record.media.map(asset=>`${asset.title||asset.kind} · ${asset.width&&asset.height?`${asset.width}×${asset.height}`:"图片"}${asset.size?` · ${Math.round(asset.size/1024)} KB`:""}`).join("；")||"无图片";
  if(field==="mediaTombstones")return `${record.mediaTombstones?.length||0} 项已移除图片`;
  if(field==="sourceUrl")return record.sourceUrl?"已填写来源链接":"未填写";
  const value=(record as unknown as Record<string,unknown>)[field];
  if(value===undefined||value===null||value==="")return "未填写";
  if(field==="status")return ({watched:"已看",planned:"计划",wish:"想看"} as Record<string,string>)[String(value)]||String(value);
  if(field==="deletedAt")return value?"已移入回收站":"正常";
  const content=typeof value==="object"?JSON.stringify(value):String(value);
  return content.slice(0,500);
}

/** Read only: display which old records require review, without selecting a winner. */
export async function reviewMigrationReadOnly(
  local: Pick<RecordRepository, "scope" | "list">,
  cloud: Pick<CloudRecordAdapter, "provider" | "identity" | "accountScope" | "includeMedia" | "list" | "listForSync">,
  baseline: Pick<RevisionBaselineStore, "read">,
  recordId?: string,
  webClock?:number,
  offset = 0,
): Promise<MigrationReview> {
  if (!local.scope || cloud.accountScope !== local.scope || !cloud.identity.trim()) {
    throw new Error("V3 migration review identity mismatch");
  }
  const [locals, cloudRows] = await Promise.all([local.list(), (cloud.listForSync?.() ?? cloud.list())]);
  const device = indexRecords(locals, (row) => row.id);
  const remote = indexRecords(cloudRows, (row) => row.record.id);
  const allIds = recordId === undefined ? [...new Set([...device.keys(), ...remote.keys()])].sort() : [recordId];
  const items: MigrationReviewItem[] = [];
  let total = 0;
  for (const id of allIds) {
    const here = device.get(id);
    const there = remote.get(id)?.record;
    const localRevision=here?await recordRevision(here,cloud.includeMedia):undefined;
    const remoteRevision=there?await recordRevision(there,cloud.includeMedia):undefined;
    const clockEligible=webClock!==undefined&&here&&there&&canUseWebEditClock(here,there,newCloudOriginalWindow(here.updatedAt,there.updatedAt,webClock));
    const editClock=clockEligible?webEditClock(cloud.provider,here,there,webClock):undefined;
    const gap=trustedEditGap(editClock);
    const safe=here&&there&&localRevision!==remoteRevision&&cloud.provider==="secure-account"
      ?await safeReconcileRecord(here,there,cloud.includeMedia,baseline.read(id)):undefined;
    const decision = safe?{action:safe.kind==="merge"?"push" as const:"pull" as const,needsUserReview:false,
      reason:safe.kind==="merge"?"proved-common-ancestor-merge":"equivalent-representation"}:decideRecordSync({
      localRevision,
      remoteRevision,
      acknowledgedRevision: baseline.read(id),
      cloudMediaEnrichment:cloud.provider==="secure-account"&&cloud.includeMedia&&!!here&&!!there&&isCloudMediaEnrichment(here,there),
    });
    if (decision.action === "unchanged") continue;
    total += 1;
    if (total <= offset || items.length >= MAX_ITEMS) continue;
    const title = (here?.title || there?.title || "未命名记录").trim().slice(0, 160) || "未命名记录";
    const differingFields=here&&there?differenceNames(here,there,cloud.includeMedia):[];
    items.push({
      id,
      title,
      action: decision.action,
      reason: decision.reason,
      ...(here&&there&&webClock!==undefined&&decision.needsUserReview?{
        evidence:here.deletedAt!==there.deletedAt?"deletion" as const:!clockEligible?"media" as const:
          gap===undefined?"clock-unknown" as const:
          Math.abs(gap)<=300000000?"near" as const:gap<0?"local-newer" as const:"clock-unknown" as const,
      }:{}),
      localPresent: Boolean(here),
      remotePresent: Boolean(there),
      differingFields,
      localRevision,remoteRevision,
      localModifiedAt: here?.updatedAt,
      remoteModifiedAt: there?.updatedAt,
      ...(here&&there?{differences:differingFields.map(field=>({field,local:displayValue(here,field),cloud:displayValue(there,field)}))}:{}),
    });
  }
  return { total, displayed: items.length, truncated: total > offset + items.length, items };
}
