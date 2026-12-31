import {useState} from "react";
import type {V3SyncRuntime} from "../../infrastructure/createV3SyncRuntime";
type Plan=Awaited<ReturnType<V3SyncRuntime["previewConcertMediaRepair"]>>;
export function ConcertMediaRepairCard({preview,apply,disabled}:{preview:(raw:string)=>Promise<Plan>;apply:(plan:Plan)=>ReturnType<V3SyncRuntime["applyConcertMediaRepair"]>;disabled:boolean}){
 const [plan,setPlan]=useState<Plan|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 return <section className="settings-entry"><h3>补充演出图片</h3>
   <label>选择修复资料 <input type="file" accept=".json,application/json" disabled={disabled||busy} onChange={event=>{
     const input=event.currentTarget,file=input.files?.[0];input.value="";if(!file)return;
     setPlan(null);setMessage("");if(file.size>48*1024*1024){setMessage("文件过大");return;}setBusy(true);
     void file.text().then(preview).then(setPlan).catch(err=>setMessage(err instanceof Error?err.message:"资料无法核对")).finally(()=>setBusy(false));
   }}/></label>
   {plan&&<><p>可更新 {plan.approvals.length} 条{plan.skipped? `，跳过 ${plan.skipped} 条`:""}</p>
   {plan.approvals.length>0&&<><ul>{plan.approvals.map(({patch,title,date})=><li key={patch.recordId}><strong>{title}</strong> · {date}
     {patch.title&&<span> · 名称：{patch.title}</span>}
     {patch.date&&<span> · 更正日期：{patch.date} <a href={patch.dateSource} target="_blank" rel="noopener noreferrer">来源</a></span>}
     {patch.assets.map(asset=><span key={asset.kind} style={{display:"inline-block",margin:6,verticalAlign:"middle"}}>
       <img alt={asset.kind==="poster"?"海报预览":"座位图预览"} src={asset.dataUrl} loading="lazy" decoding="async" style={{width:110,height:85,objectFit:"contain",display:"block"}}/>
       {asset.kind==="seatMap"?"补座位图":asset.replaceExisting?"替换海报":"补海报"} <a href={asset.sourcePage} target="_blank" rel="noopener noreferrer">来源</a>
     </span>)}</li>)}</ul>
   <button disabled={busy||disabled} onClick={()=>{setBusy(true);void apply(plan).then(result=>setMessage(`已更新 ${result.updated} 条，跳过 ${result.skipped} 条${result.localPending? `，${result.localPending} 条待同步`:""}${result.uncertain?"，部分结果待确认，请重新检查。":""}`)).catch(()=>setMessage("未能确认全部结果，请重新检查。")).finally(()=>{setBusy(false);setPlan(null);});}}>确认更新</button></>}</>}
   {message&&<p role="status">{message}</p>}
 </section>;
}
