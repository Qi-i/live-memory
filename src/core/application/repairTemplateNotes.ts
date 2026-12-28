import type { EventRecord } from "../../domain";
import { stableSerialize } from "../sync/revision";
import type { CloudRecordEnvelope } from "../ports/CloudRecordAdapter";

// Exact obsolete UI copy. Never match substrings, numbers, names or price ranges.
export const festivalHelpNote = "音乐节记录按每日独立保存，支持多艺人阵容和现场照片墙。";
export const screenshotHelpNote = "由手机截图批量导入；可继续补充票根原图、座位图和现场精选照片。";
function knownExactTemplate(r:EventRecord, note:string|undefined) {
  return (r.category==="festival"&&note===festivalHelpNote)||note===screenshotHelpNote;
}
export type NoteFix = {
  id: string; title: string; revision: string; before: string; after: string;
  protectedHash: string;
};
export type NotePlan = { scope: string; epoch: number; fixes: NoteFix[] };
export type NoteResult = { id:string; state:"verified"|"conflict"|"unverified"; revision?:string; localSyncPending?:boolean };

export async function noteProtectedHash(r: EventRecord) {
  const {note:_note,...protectedFields}=r;
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(stableSerialize(protectedFields)));
  return Array.from(new Uint8Array(bytes), n=>n.toString(16).padStart(2,"0")).join("");
}

export async function planFestivalNotes(scope:string, epoch:number, rows:CloudRecordEnvelope[]):Promise<NotePlan> {
  if(!scope) throw Error("请先登录演出档案账号");
  const matches=rows.filter(({record:r})=>!r.deletedAt&&knownExactTemplate(r,r.note));
  return {scope,epoch,fixes:await Promise.all(matches.map(async ({record:r,serverRevision})=>({
    id:r.id,title:r.title,revision:serverRevision,before:r.note!,after:"",protectedHash:await noteProtectedHash(r),
  })))};
}

export async function matchesNoteFix(row:CloudRecordEnvelope|undefined, f:NoteFix, before:boolean) {
  if(!row || row.record.id!==f.id || row.record.deletedAt)return false;
  if(!((knownExactTemplate(row.record,f.before)&&f.after==="")||(f.before===""&&knownExactTemplate(row.record,f.after))))return false;
  if(row.record.note!==(before?f.before:f.after) || !/^[1-9]\d*$/.test(f.revision) ||
     !/^[1-9]\d*$/.test(row.serverRevision))return false;
  if(before?row.serverRevision!==f.revision:Number(row.serverRevision)!==Number(f.revision)+1)return false;
  return (await noteProtectedHash(row.record))===f.protectedHash;
}

export function reverseVerified(plan:NotePlan, results:NoteResult[]):NotePlan {
  const ready=new Map(results.filter(r=>r.state==="verified"&&r.revision).map(r=>[r.id,r.revision!]));
  return {scope:plan.scope,epoch:plan.epoch,fixes:plan.fixes.filter(f=>ready.has(f.id)).map(f=>({
    ...f,revision:ready.get(f.id)!,before:f.after,after:f.before,
  }))};
}
