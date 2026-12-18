import type {EventRecord} from "../../domain";
import type {CloudRecordAdapter} from "../ports/CloudRecordAdapter";
import type {RecordRepository} from "../ports/RecordRepository";
import type {RevisionLedger} from "../ports/RevisionLedger";
import {recordRevision} from "../sync/revision";

export interface HistoryApproval {id:string;localRevision:string;remoteRevision:string}

export async function recoverUnbasedHistory(
  local:RecordRepository, cloud:CloudRecordAdapter, ledger:RevisionLedger,
  selected:readonly HistoryApproval[],
  saveBackup:(records:EventRecord[])=>Promise<void>, assertScope:()=>void,
):Promise<{updated:number;pending:number}> {
  if(cloud.provider!=="secure-account"||!cloud.includeMedia||!cloud.listForSync||!cloud.prepareIncoming||
    cloud.accountScope!==local.scope||cloud.accountScope!==ledger.accountScope||
    cloud.provider!==ledger.provider||cloud.identity!==ledger.identity||!selected.length||
    selected.length>100||new Set(selected.map(x=>x.id)).size!==selected.length){
    throw Error("V3_HISTORY_RECOVERY_UNAVAILABLE");
  }
  assertScope();
  const [snapshot,remote,baseline]=await Promise.all([local.list(),cloud.listForSync(),ledger.snapshot()]);
  assertScope();
  const localMap=new Map(snapshot.map(x=>[x.id,x]));
  const cloudMap=new Map(remote.map(x=>[x.record.id,x]));
  const candidates=new Map<string,{previous:EventRecord;next:EventRecord;serverRevision:string;revision:string}>();
  for(const item of selected){
    const here=localMap.get(item.id),there=cloudMap.get(item.id);
    if(!here||!there||baseline.has(item.id)||item.localRevision===item.remoteRevision||
      await recordRevision(here)!==item.localRevision||await recordRevision(there.record)!==item.remoteRevision)continue;
    try{
      const next=await cloud.prepareIncoming(there.record);
      if(next.id!==item.id||await recordRevision(next)!==item.remoteRevision)throw Error("V3_RECOVERY_PAYLOAD_CHANGED");
      candidates.set(item.id,{previous:here,next,serverRevision:there.serverRevision,revision:item.remoteRevision});
    }catch(error){
      if(!(error instanceof Error)||!/^V3_(?:ACCOUNT_MEDIA_|OFFLINE_MEDIA_|OFFLINE_CACHE_UNAVAILABLE)/.test(error.message))throw error;
    }
    assertScope();
  }
  if(!candidates.size)return {updated:0,pending:selected.length};
  // Backup persistence can take time. Check the approved cloud and ledger
  // versions after it completes, immediately before changing the local archive.
  await saveBackup([...candidates.values()].map(x=>x.previous));
  const [latest,baselineAgain]=await Promise.all([cloud.listForSync(),ledger.snapshot()]);
  assertScope();
  const latestById=new Map(latest.map(x=>[x.record.id,x]));
  for(const [id,entry] of candidates){
    const now=latestById.get(id);
    if(baselineAgain.has(id)||!now||now.serverRevision!==entry.serverRevision||
      await recordRevision(now.record)!==entry.revision)candidates.delete(id);
  }
  if(!candidates.size)return {updated:0,pending:selected.length};
  assertScope();
  const applied=await local.applyRemoteIfUnchanged(snapshot,[...candidates.values()].map(x=>x.next),{includeMedia:true});
  assertScope();
  const saved=await ledger.commitIfUnchanged(baselineAgain,applied.acceptedIds.map(id=>({id,revision:candidates.get(id)!.revision})));
  return {updated:applied.acceptedIds.length,pending:selected.length-applied.acceptedIds.length+saved.deferredIds.length};
}
