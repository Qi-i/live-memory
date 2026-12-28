import {useSyncExternalStore} from "react";
import {reverseVerified,type NotePlan,type NoteResult} from "../../core/application/repairTemplateNotes";
import type {NoteRepairUiSession} from "./noteRepairUiSession";

type Props={session:NoteRepairUiSession;disabled?:boolean;preview:()=>Promise<NotePlan>;apply:(plan:NotePlan)=>Promise<NoteResult[]>};
export function FestivalNoteRepairCard({session,disabled,preview,apply}:Props) {
  const {plan,undo,chosen,info,busy}=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
  async function run(kind:"preview"|"apply"|"undo"){
    if(disabled)return;
    const start=session.begin();if(!start)return;
    try{
      if(kind==="preview"){
        const p=await preview();
        if(p.scope!==session.scope||p.epoch!==session.epoch)throw Error("账号已切换");
        session.update({plan:p,chosen:p.fixes.map(f=>f.id),
          info:p.fixes.length?"只列出与旧版功能说明完全相同的备注。":"没有需要清理的模板备注。"});
      }else{
        const p=kind==="undo"?start.undo:start.plan&&{...start.plan,fixes:start.plan.fixes.filter(f=>start.chosen.includes(f.id))};
        if(!p?.fixes.length)throw Error("没有选中的记录。");
        if(p.scope!==session.scope||p.epoch!==session.epoch)throw Error("账号已切换");
        const out=await apply(p);
        const ok=out.filter(r=>r.state==="verified").length;
        const nextUndo=kind==="apply"?reverseVerified(p,out):ok===p.fixes.length?null:
          {...p,fixes:p.fixes.filter(f=>!out.some(r=>r.id===f.id&&r.state==="verified"))};
        session.update({undo:nextUndo,plan:null,chosen:[],info:
          (kind==="apply"?"已清理":"已恢复")+" "+ok+" / "+p.fixes.length+" 条（云端独立回读）。"+
          (ok===p.fixes.length?"":"有记录未验证，请刷新预览。")+
          (out.some(r=>r.localSyncPending)?" 部分本机记录需同步，请勿重复提交。":"")});
      }
    }catch(e){session.update({info:e instanceof Error?e.message:"操作未确认，请刷新预览。"});}
    finally{session.finish();}
  }
  return <section className="v3-settings-card v3-common-settings" aria-label="演出备注整理">
    <div className="v3-settings-card-head"><strong>演出备注整理</strong></div>
    <button type="button" disabled={busy||disabled} onClick={()=>void run("preview")}>预览重复的功能说明</button>
    {plan?.fixes.length ? <><p>删除选中档案中这段旧版界面说明，保留票档、个人文字和照片。</p>
      {[...new Set(plan.fixes.map(f=>f.before))].map(note=><blockquote key={note}>{note}</blockquote>)}
      {plan.fixes.map(f=><label className="v3-common-toggle" key={f.id}><input type="checkbox" disabled={busy||disabled}
        checked={chosen.includes(f.id)} onChange={e=>{
          const old=session.getSnapshot().chosen;
          session.update({chosen:e.target.checked?[...old,f.id]:old.filter(x=>x!==f.id)});
        }}/>{f.title}</label>)}
      <button type="button" disabled={busy||disabled||!chosen.length} onClick={()=>void run("apply")}>清理选中的 {chosen.length} 条</button>
    </>:null}
    {undo?.fixes.length?<button type="button" disabled={busy||disabled} onClick={()=>void run("undo")}>撤销本轮清理</button>:null}
    {info&&<p role="status">{info}</p>}
  </section>;
}
