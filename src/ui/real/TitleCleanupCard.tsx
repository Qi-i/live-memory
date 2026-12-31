import {useState} from "react";
import type {V3SyncRuntime} from "../../infrastructure/createV3SyncRuntime";
type Plan=Awaited<ReturnType<V3SyncRuntime["previewTitleCleanup"]>>;
export function TitleCleanupCard({preview,apply,disabled}:{preview:()=>Promise<Plan>;apply:(plan:Plan)=>ReturnType<V3SyncRuntime["applyTitleCleanup"]>;disabled:boolean}){
  const [plan,setPlan]=useState<Plan|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  return <section className="settings-entry"><h3>整理演出名称</h3>
    <button disabled={busy||disabled} onClick={()=>{setBusy(true);setMessage("");setPlan(null);void preview().then(setPlan).catch(()=>setMessage("检查未完成，请重新同步后试试。")).finally(()=>setBusy(false));}}>检查重复城市</button>
    {plan&&<><p>可整理 {plan.approvals.length} 条{plan.skipped? `，${plan.skipped} 条待同步`:""}</p>
      {plan.approvals.length>0&&<><ul>{plan.approvals.map(item=><li key={item.id}>{item.beforeTitle} → {item.afterTitle}</li>)}</ul>
      <button disabled={busy||disabled} onClick={()=>{setBusy(true);void apply(plan).then(result=>setMessage(`已整理 ${result.updated} 条，跳过 ${result.skipped} 条${result.localPending? `，${result.localPending} 条待同步`:""}${result.uncertain? "，部分结果待确认，请重新检查。":""}`)).catch(()=>setMessage("未能确认全部结果，请重新检查。")).finally(()=>{setBusy(false);setPlan(null);});}}>整理这 {plan.approvals.length} 条</button></>}
    </>}{message&&<p role="status">{message}</p>}
  </section>;
}
