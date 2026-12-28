import {useEffect,useRef,useState} from "react";
import {reverseVerified,type NotePlan,type NoteResult} from "../../core/application/repairTemplateNotes";

type Props={scope:string;disabled?:boolean;preview:()=>Promise<NotePlan>;apply:(plan:NotePlan)=>Promise<NoteResult[]>};
export function FestivalNoteRepairCard({scope,disabled,preview,apply}:Props) {
  const [plan,setPlan]=useState<NotePlan|null>(null),[undo,setUndo]=useState<NotePlan|null>(null);
  const [chosen,setChosen]=useState<string[]>([]),[info,setInfo]=useState(""),[busy,setBusy]=useState(false);
  const lock=useRef(false), identity=useRef(scope);identity.current=scope;
  useEffect(()=>{setPlan(null);setUndo(null);setChosen([]);setInfo("");},[scope]);
  async function run(kind:"preview"|"apply"|"undo"){
    if(lock.current||disabled)return;
    const expected=scope;
    lock.current=true;setBusy(true);setInfo("");
    try{
      if(kind==="preview"){
        const p=await preview();
        if(identity.current!==expected)return;
        setPlan(p);setChosen(p.fixes.map(f=>f.id));
        setInfo(p.fixes.length?"只列出与旧版功能说明完全相同的备注。":"没有需要清理的模板备注。");
      }else{
        const p=kind==="undo"?undo:plan&&{...plan,fixes:plan.fixes.filter(f=>chosen.includes(f.id))};
        if(!p?.fixes.length)throw Error("没有选中的记录。");
        const out=await apply(p);
        if(identity.current!==expected)return;
        const ok=out.filter(r=>r.state==="verified").length;
        if(kind==="apply")setUndo(reverseVerified(p,out));
        else if(ok===p.fixes.length)setUndo(null);
        else setUndo({...p,fixes:p.fixes.filter(f=>!out.some(r=>r.id===f.id&&r.state==="verified"))});
        setPlan(null);setChosen([]);
        setInfo((kind==="apply"?"已清理":"已恢复")+" "+ok+" / "+p.fixes.length+" 条（云端独立回读）。"+
          (ok===p.fixes.length?"":"有记录未验证，请刷新预览。")+
          (out.some(r=>r.localSyncPending)?" 部分本机记录需同步，请勿重复提交。":""));
      }
    }catch(e){if(identity.current===expected)setInfo(e instanceof Error?e.message:"操作未确认，请刷新预览。");}
    finally{lock.current=false;if(identity.current===expected)setBusy(false);}
  }
  return <section className="v3-settings-card v3-common-settings" aria-label="演出备注整理">
    <div className="v3-settings-card-head"><strong>演出备注整理</strong></div>
    <button type="button" disabled={busy||disabled} onClick={()=>void run("preview")}>预览重复的功能说明</button>
    {plan?.fixes.length ? <><p>删除选中档案中这段旧版界面说明，保留票档、个人文字和照片。</p>
      {[...new Set(plan.fixes.map(f=>f.before))].map(note=><blockquote key={note}>{note}</blockquote>)}
      {plan.fixes.map(f=><label className="v3-common-toggle" key={f.id}><input type="checkbox" disabled={busy||disabled}
        checked={chosen.includes(f.id)} onChange={e=>setChosen(old=>e.target.checked?[...old,f.id]:old.filter(x=>x!==f.id))}/>{f.title}</label>)}
      <button type="button" disabled={busy||disabled||!chosen.length} onClick={()=>void run("apply")}>清理选中的 {chosen.length} 条</button>
    </>:null}
    {undo?.fixes.length?<button type="button" disabled={busy||disabled} onClick={()=>void run("undo")}>撤销本轮清理</button>:null}
    {info&&<p role="status">{info}</p>}
  </section>;
}
