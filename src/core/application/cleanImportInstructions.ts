import type {EventRecord} from "../../domain";
import {RemoteRevisionChanged,type CloudRecordEnvelope} from "../ports/CloudRecordAdapter";
import type {RecordRepository} from "../ports/RecordRepository";
import {recordContentEqual,recordRevision} from "../sync/revision";
import {isHistoricalImportInstruction} from "./importInstructionNote";

export type ImportInstructionApproval={id:string;serverRevision:string;localDigest:string;beforeTitle?:string;afterTitle?:string};
export type ImportInstructionResult={updated:number;skipped:number;localPending:number;uncertain:number;notAttempted:number};
type MetadataEditPolicy={eligible:(row:EventRecord)=>boolean;rewrite:(row:EventRecord)=>EventRecord;preview?:(row:EventRecord)=>{beforeTitle:string;afterTitle:string}};
const defaultPolicy:MetadataEditPolicy={eligible:row=>isHistoricalImportInstruction(row.note),rewrite:row=>{const {note:discarded,...remaining}=row;return {...remaining,updatedAt:new Date().toISOString()};}};
const eligible=(row:EventRecord|undefined,policy:MetadataEditPolicy)=>!!row&&!row.deletedAt&&policy.eligible(row);

export async function previewImportInstructions(
  local:Pick<RecordRepository,"list">,
  read:()=>Promise<CloudRecordEnvelope[]>,
  guard:()=>void,
  policy:MetadataEditPolicy=defaultPolicy,
):Promise<{approvals:ImportInstructionApproval[];skipped:number}>{
  guard();
  const [snapshot,cloud]=await Promise.all([local.list(),read()]);
  guard();
  const byId=new Map(snapshot.map(row=>[row.id,row]));
  const approvals:ImportInstructionApproval[]=[];
  let skipped=0;
  for(const row of cloud){
    if(!eligible(row.record,policy))continue;
    const here=byId.get(row.record.id);
    if(!here||!recordContentEqual(here,row.record,true)){skipped++;continue;}
    approvals.push({id:here.id,serverRevision:row.serverRevision,localDigest:await recordRevision(here),...policy.preview?.(here)});
  }
  guard();
  return {approvals,skipped};
}

export async function cleanImportInstructions(
  local:Pick<RecordRepository,"list"|"applyRemoteIfUnchanged">,
  read:()=>Promise<CloudRecordEnvelope[]>,
  commit:(record:EventRecord,previous:CloudRecordEnvelope)=>Promise<CloudRecordEnvelope>,
  acknowledge:(record:EventRecord)=>Promise<boolean>,
  approved:readonly ImportInstructionApproval[],
  guard:()=>void,
  policy:MetadataEditPolicy=defaultPolicy,
):Promise<ImportInstructionResult>{
  guard();
  const cloud=new Map((await read()).map(row=>[row.record.id,row]));
  const unique=[...new Map(approved.map(item=>[item.id,item])).values()];
  const result={updated:0,skipped:0,localPending:0,uncertain:0,notAttempted:0};
  for(const [index,approval] of unique.entries()){
    guard();
    const before=cloud.get(approval.id);
    const snapshot=await local.list();
    const here=snapshot.find(row=>row.id===approval.id);
    if(!before||before.serverRevision!==approval.serverRevision||!eligible(before.record,policy)||!here||
       await recordRevision(here)!==approval.localDigest||!recordContentEqual(here,before.record,true)){
      result.skipped++;continue;
    }
    const next=policy.rewrite(before.record);
    guard();
    let accepted:CloudRecordEnvelope;
    try{accepted=await commit(next,before);}
    catch(error){
      if(error instanceof RemoteRevisionChanged){result.skipped++;continue;}
      guard();
      result.uncertain=1;
      result.notAttempted=unique.length-index-1;
      break;
    }
    result.updated++;
    guard();
    // Apply against the exact pre-request local snapshot. Keep local playable media.
    try{
      const applied=await local.applyRemoteIfUnchanged(snapshot,[{...accepted.record,media:here.media}],{includeMedia:true});
      if(!applied.acceptedIds.includes(approval.id)||!await acknowledge(accepted.record))result.localPending++;
    }catch{
      guard();
      result.localPending++;
    }
  }
  return result;
}
