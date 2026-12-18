import {useState} from "react";
import type {MigrationReviewItem} from "../../core/application/reviewMigrationReadOnly";
import type {HistoryApproval} from "../../core/application/recoverUnbasedHistory";
import {currentStorageScope} from "../../storage";

export function HistoryRecovery({items,apply}:{items:MigrationReviewItem[];apply:(items:HistoryApproval[])=>Promise<{updated:number;pending:number}>}){
  const [checked,setChecked]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const eligible=items.filter(x=>x.action==="unbased-divergence"&&x.localRevision&&x.remoteRevision);
  const selectionKey=(x:MigrationReviewItem)=>JSON.stringify([x.id,x.localRevision,x.remoteRevision]);
  const selected=eligible.filter(x=>checked.includes(selectionKey(x)));
  async function confirm(){
    if(!selected.length||busy)return;
    setBusy(true);setStatus("");
    try{
      const result=await apply(selected.map(x=>({id:x.id,localRevision:x.localRevision!,remoteRevision:x.remoteRevision!})));
      setChecked([]);
      setStatus("已更新 "+result.updated+" 条网页档案。"+(result.pending?" "+result.pending+" 条条件已变化或图片待核验。":""));
    }catch{setStatus("未完成批量核对。请重新读取差异。");}
    finally{setBusy(false);}
  }
  async function backup(){
    try{
      const {latestHistoryRecoveryBackup}=await import("../../infrastructure/indexedDb/historyRecoveryBackup");
      const result=await latestHistoryRecoveryBackup(currentStorageScope());
      if(!result?.records.length){setStatus("此浏览器还没有批量核对旧版。");return;}
      const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:"application/json"}));
      const anchor=document.createElement("a");
      anchor.href=url;anchor.download="Live-Memory-网页旧版-"+result.createdAt.slice(0,10)+".json";
      document.body.append(anchor);anchor.click();anchor.remove();
      setTimeout(()=>URL.revokeObjectURL(url),10_000);
    }catch{setStatus("未能读取此浏览器的旧版存档。");}
  }
  return <section className="v3-history-recovery" aria-label="批量核对缺少同步记录的档案">
    {eligible.length>0&&<>
      <p>核对下方两端内容，勾选需要用云端更新的档案。更新前保留网页旧版，云端不变。</p>
      <label><input type="checkbox" disabled={busy} checked={selected.length===eligible.length}
        onChange={e=>setChecked(e.target.checked?eligible.map(selectionKey):[])}/> 全选缺少同步记录的 {eligible.length} 条</label>
      <div className="v3-history-recovery-list">
        {eligible.map(row=><label key={row.id}><input type="checkbox" checked={checked.includes(selectionKey(row))} disabled={busy}
          onChange={e=>setChecked(current=>e.target.checked?[...current,selectionKey(row)]:current.filter(id=>id!==selectionKey(row)))}/>
          <span>{row.title}</span></label>)}
      </div>
      <button type="button" disabled={busy||!selected.length} onClick={()=>void confirm()}>
        {busy?"正在核对并保存…":"用云端更新选中的 "+selected.length+" 条"}
      </button>
    </>}
    <button type="button" disabled={busy} onClick={()=>void backup()}>下载上次批量核对的网页旧版</button>
    {status&&<p role="status">{status}</p>}
  </section>;
}
