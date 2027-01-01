import type {EventRecord,MediaAsset} from "../../domain";
import {createId} from "../../domain";
import {displayConcertTitle} from "./eventTitle";
import {recordContentEqual,recordRevision} from "../sync/revision";
import type {RecordRepository} from "../ports/RecordRepository";
import {RemoteRevisionChanged,type CloudRecordEnvelope} from "../ports/CloudRecordAdapter";
export type ConcertAsset={kind:"poster"|"seatMap";dataUrl:string;mime:string;sha256:string;sourceUrl:string;sourcePage:string;replaceExisting?:boolean;};
export type ConcertMediaPatch={recordId:string;expected:{title:string;date:string;city:string;venue:string;time?:string};title?:string;date?:string;dateSource?:string;time?:string;timeSource?:string;assets:ConcertAsset[];};
type PatchApproval={patch:ConcertMediaPatch;serverRevision:string;localDigest:string;title:string;date:string;};
export type MediaRepairPlan={approvals:PatchApproval[];skipped:number;};
const trustedUrl=(value:unknown)=>typeof value==="string"&&value.length<=4096&&/^https:\/\/[^\s<>"']+$/.test(value);
const validDate=(value:unknown):value is string=>{
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=Date.parse(value+"T00:00:00Z");return Number.isFinite(date)&&new Date(date).toISOString().slice(0,10)===value;
};
const validTime=(value:unknown):value is string=>typeof value==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const dateConflict=(row:EventRecord,patch:ConcertMediaPatch,rows:readonly EventRecord[])=>!!patch.date&&patch.date!==row.date&&rows.some(other=>
  other.id!==row.id&&!other.deletedAt&&other.date===patch.date&&other.city===row.city&&other.venue===row.venue&&
  displayConcertTitle(other.title,other.city)===displayConcertTitle(row.title,row.city));
const expectedMatch=(row:EventRecord,patch:ConcertMediaPatch)=>!row.deletedAt&&row.id===patch.recordId&&(["city","venue"] as const).every(k=>row[k]===patch.expected[k])&&(row.date===patch.expected.date||row.date===patch.date)&&(patch.time!==undefined?row.title===patch.expected.title:row.title===patch.expected.title||row.title===displayConcertTitle(patch.expected.title,patch.expected.city))&&(patch.time===undefined||row.time===patch.expected.time||row.time===patch.time);
function hasExactAsset(row:EventRecord,asset:ConcertAsset){
  return row.media.some(m=>m.kind===asset.kind&&m.recordId===row.id&&m.storagePath?.includes("/v3/")&&new RegExp("/"+asset.sha256+"\\.(?:jpg|jpeg|png|webp)$").test(m.storagePath));
}
function remainingPatch(row:EventRecord,patch:ConcertMediaPatch):ConcertMediaPatch {
  if(patch.time!==undefined&&patch.time===row.time) return {...patch,time:undefined,timeSource:undefined,expected:{...patch.expected,time:undefined}};
  return {...patch,title:patch.title===row.title?undefined:patch.title,date:patch.date===row.date?undefined:patch.date,dateSource:patch.date===row.date?undefined:patch.dateSource,expected:{...patch.expected,date:patch.date===row.date?row.date:patch.expected.date},assets:patch.assets.filter(a=>!hasExactAsset(row,a))};
}
function assetEligible(row:EventRecord,asset:ConcertAsset){
 const current=row.media.filter(m=>m.kind===asset.kind);
 return current.length===0||asset.kind==="poster"&&asset.replaceExisting===true;
}
export async function parseConcertMediaRepair(raw:string):Promise<ConcertMediaPatch[]>{
 if(raw.length>48*1024*1024)throw Error("文件过大");
 const value=JSON.parse(raw);
 if(!value||value.schema!=="live-memory-media-repair-v1"||!Array.isArray(value.patches)||value.patches.length<1||value.patches.length>80)throw Error("不支持的修复文件");
 const ids=new Set<string>();let bytesTotal=0;
 for(const p of value.patches){
   if(!p||typeof p.recordId!=="string"||!p.recordId||ids.has(p.recordId)||!p.expected||
      !["title","date","city","venue"].every(k=>typeof p.expected[k]==="string")||!Array.isArray(p.assets)||p.assets.length>2||
      (p.title!==undefined&&(typeof p.title!=="string"||p.title!==displayConcertTitle(p.expected.title,p.expected.city)||p.title===p.expected.title))||
      (!validDate(p.expected.date))||
      (p.date!==undefined&&(!validDate(p.date)||p.date===p.expected.date||!trustedUrl(p.dateSource)))||
      (p.date===undefined&&p.dateSource!==undefined)||
      (p.time!==undefined&&(!validTime(p.time)||!validTime(p.expected.time)||p.time===p.expected.time||!trustedUrl(p.timeSource)||value.patches.length!==1||p.title!==undefined||p.date!==undefined||p.assets.length!==0))||
      (p.time===undefined&&(p.timeSource!==undefined||p.expected.time!==undefined))||
      (!p.assets.length&&p.title===undefined&&p.date===undefined&&p.time===undefined))throw Error("档案匹配信息不合规");ids.add(p.recordId);
   const kinds=new Set();
   for(const a of p.assets){
     if(!a||!["poster","seatMap"].includes(a.kind)||kinds.has(a.kind)||!["image/png","image/jpeg","image/webp"].includes(a.mime)||
       typeof a.dataUrl!=="string"||!a.dataUrl.startsWith("data:"+a.mime+";base64,")||a.dataUrl.length>8*1024*1024||
       !/^[0-9a-f]{64}$/.test(a.sha256||"")||!trustedUrl(a.sourceUrl)||!trustedUrl(a.sourcePage)||
       (a.replaceExisting!==undefined&&typeof a.replaceExisting!=="boolean")||(a.kind!=="poster"&&a.replaceExisting===true))throw Error("图片资料不合规");kinds.add(a.kind);
     const data=atob(a.dataUrl.split(",",2)[1]);const b=Uint8Array.from(data,c=>c.charCodeAt(0));bytesTotal+=b.length;
     if(bytesTotal>32*1024*1024||b.length<16)throw Error("图片大小不合规");
     const magic=a.mime==="image/png"?b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71:a.mime==="image/jpeg"?b[0]===255&&b[1]===216&&b[2]===255:String.fromCharCode(...b.slice(0,4))==="RIFF"&&String.fromCharCode(...b.slice(8,12))==="WEBP";
     const hash=[...new Uint8Array(await crypto.subtle.digest("SHA-256",b))].map(x=>x.toString(16).padStart(2,"0")).join("");
     if(!magic||hash!==a.sha256)throw Error("图片校验失败");
     // Decode actual image bytes, not merely a claimed MIME and hash.
     const bitmap=await createImageBitmap(new Blob([b],{type:a.mime}));
     try{if(bitmap.width<32||bitmap.height<32||bitmap.width>12000||bitmap.height>12000||bitmap.width*bitmap.height>36000000)throw Error("图片分辨率不合规");}finally{bitmap.close();}
   }
 }
 return value.patches as ConcertMediaPatch[];
}
function eligible(row:EventRecord,patch:ConcertMediaPatch){
 return expectedMatch(row,patch)&&patch.assets.every(a=>assetEligible(row,a));
}
export function repairMediaDraft(row:EventRecord,patch:ConcertMediaPatch):EventRecord{
 if(!eligible(row,patch))throw Error("档案已变化，或已存在座位图");
 const ts=new Date().toISOString();
 // A time-only task must not rewrite any media, tombstones or event status.
 if(patch.time!==undefined) return {...row,time:patch.time,updatedAt:ts};
 const removed=row.media.filter(m=>patch.assets.some(a=>a.kind===m.kind&&a.replaceExisting===true));
 const kept=row.media.filter(m=>!removed.includes(m));
 const appended:MediaAsset[]=patch.assets.map(a=>({id:createId("media"),recordId:row.id,kind:a.kind,
  src:a.dataUrl,mimeType:a.mime,size:atob(a.dataUrl.split(",",2)[1]).length,source:"local",createdAt:ts,updatedAt:ts}));
 return {...row,title:patch.title??row.title,date:patch.date??row.date,media:[...kept,...appended],mediaTombstones:[...(row.mediaTombstones??[]),...removed.map(m=>({id:m.id,storagePath:m.storagePath,deletedAt:ts}))],updatedAt:ts};
}
export async function previewConcertMediaRepair(local:Pick<RecordRepository,"list">,read:()=>Promise<CloudRecordEnvelope[]>,patches:ConcertMediaPatch[],guard:()=>void):Promise<MediaRepairPlan>{
 guard();const snapshot=await local.list(),cloud=new Map((await read()).map(r=>[r.record.id,r]));guard();
 const localById=new Map(snapshot.map(r=>[r.id,r]));const approvals:PatchApproval[]=[];let skipped=0;
 for(const patch of patches){const before=cloud.get(patch.recordId),here=localById.get(patch.recordId);
 if(!before||!here||!recordContentEqual(here,before.record,true)){skipped++;continue;}
 const remaining=remainingPatch(before.record,patch);
 if(!eligible(before.record,remaining)||dateConflict(before.record,remaining,[...snapshot,...[...cloud.values()].map(row=>row.record)])||(!remaining.assets.length&&remaining.title===undefined&&remaining.date===undefined&&remaining.time===undefined)){skipped++;continue;}
 approvals.push({patch:remaining,serverRevision:before.serverRevision,localDigest:await recordRevision(here),title:before.record.title,date:before.record.date});}
 guard();return {approvals,skipped};
}
export async function applyConcertMediaRepair(local:Pick<RecordRepository,"list"|"applyRemoteIfUnchanged">,read:()=>Promise<CloudRecordEnvelope[]>,commit:(next:EventRecord,previous:CloudRecordEnvelope,assetsChanged:boolean)=>Promise<CloudRecordEnvelope>,acknowledge:(record:EventRecord)=>Promise<boolean>,plan:MediaRepairPlan,guard:()=>void){
 guard();const cloud=new Map((await read()).map(r=>[r.record.id,r]));const result={updated:0,skipped:0,localPending:0,uncertain:0,notAttempted:0};
 for(const [index,approval] of plan.approvals.entries()){
 guard();const patch=approval.patch,snapshot=await local.list(),here=snapshot.find(r=>r.id===patch.recordId);
 const currentCloud=patch.date?new Map((await read()).map(r=>[r.record.id,r])):cloud;guard();const before=currentCloud.get(patch.recordId);
 if(!before||before.serverRevision!==approval.serverRevision||!here||!eligible(before.record,patch)||dateConflict(before.record,patch,[...snapshot,...[...currentCloud.values()].map(row=>row.record)])||await recordRevision(here)!==approval.localDigest||!recordContentEqual(here,before.record,true)){result.skipped++;continue;}
 // Stage through the existing authenticated transport. The adapter verifies
 // immutable source bytes before CAS. Existing media not replaced remains.
 const next=repairMediaDraft(before.record,patch);let accepted:CloudRecordEnvelope;
 try{accepted=await commit(next,before,patch.assets.length>0);}catch(err){
 if(err instanceof RemoteRevisionChanged){result.skipped++;continue;}
 guard();result.uncertain=1;result.notAttempted=plan.approvals.length-index-1;break;}
 result.updated++;guard();
 try{const applied=await local.applyRemoteIfUnchanged(snapshot,[patch.assets.length?accepted.record:{...accepted.record,media:here.media}],{includeMedia:true});if(!applied.acceptedIds.includes(patch.recordId)||!await acknowledge(accepted.record))result.localPending++;}
 catch{guard();result.localPending++;}
 }
 return result;
}
