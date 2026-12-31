import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Cloud, CloudDownload, X } from "lucide-react";
import type { MigrationReview,MigrationReviewItem } from "../../core/application/reviewMigrationReadOnly";
import type { SyncStatusMessage } from "../../core/application/auditSyncReadOnly";
import type { MediaProofReceipt } from "../../core/application/verifyUnbasedMedia";
import "./syncInbox.css";
import { SemanticLabel } from "../SemanticLabel";

const fieldNames:Record<string,string>={title:"演出名称",date:"日期",time:"时间",city:"城市",venue:"场馆",address:"地址",coordinates:"坐标",artists:"艺人",lineup:"阵容",price:"票价",publicPriceRange:"票价范围",seat:"座位",companions:"同行人",tags:"标签",note:"备注",setlist:"歌单",sourceChannel:"购买平台",sourceUrl:"来源链接",media:"图片",mediaTombstones:"图片删除记录",status:"观看状态",recordState:"场次状态",deletedAt:"回收站状态",favorite:"收藏",category:"演出类型",colors:"配色",importConfidence:"导入信息",ticketPlatform:"票务平台",tourName:"巡演主题"};
const captions:Record<MigrationReviewItem["action"],string>={"push-new":"待上传 · 本机新增","pull-new":"待下载 · 云端新增",push:"待上传 · 本机已更新",pull:"待下载 · 云端已更新",conflict:"两端均有修改","unbased-divergence":"内容待核对","defer-absence":"一端缺少记录"};
export function explainSyncItem(item:MigrationReviewItem){
  if(item.reason==="cloud-media-enrichment")return "云端新增了图片或补全了原图信息，同步时自动下载。";
  if(item.evidence==="deletion")return "两端的移除状态不同，需确认这场演出是否保留。";
  if(item.evidence==="media")return item.differingFields.some(field=>field!=="media"&&field!=="mediaTombstones")?"图片与其他字段均有差异，两端均已保留。":"原件尚未通过无损核验，两端均已保留。";
  if(item.evidence==="near"||item.evidence==="local-newer"||item.evidence==="clock-unknown")return "现有内容尚不能证明无损合并，两端均已保留。";
  switch(item.action){
    case "push-new":return "仅本机有这场演出。";
    case "pull-new":return "仅云端有这场演出。";
    case "pull":return "从上次同步以来，只有云端内容改变。";
    case "push":return "从上次同步以来，只有本机内容改变。";
    case "conflict":return "两端都修改了上次同步的内容，无法自动选择版本。";
    case "unbased-divergence":return "尚无共同同步记录；已保留两端内容，等待无损核验。";
    case "defer-absence":return item.localPresent?"上次已同步的档案这次未在云端返回；暂留本机，不推断删除。":"本机缺少上次同步过的档案；暂留云端，不推断删除。";
  }
}
function formatTime(raw?:string){
  if(!raw)return "无时间记录";
  const t=new Date(raw);
  return Number.isFinite(t.getTime())?new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(t):"无时间记录";
}
type Props={issue:SyncStatusMessage|null; revision:number; busy:boolean; ready:boolean; connecting?:boolean; reconnect?:()=>void; blockedMedia?:readonly string[];
  inspect:(offset:number)=>Promise<MigrationReview>; sync:()=>Promise<boolean|undefined>;
  choose:(item:MigrationReviewItem,side:"cloud"|"local")=>Promise<void>;
  proveMedia?:(item:MigrationReviewItem)=>Promise<MediaProofReceipt>;
  mergeMedia?:(item:MigrationReviewItem,proofToken:string)=>Promise<void>;
};
type Selection={item:MigrationReviewItem;side:"local"|"cloud"};
const selectable=(item:MigrationReviewItem)=>Boolean(["conflict","unbased-divergence"].includes(item.action)&&item.localRevision&&item.remoteRevision);
const failureText=(err:unknown)=>{
  const s=err instanceof Error?err.message:"";
  if(/MEDIA|OFFLINE_CACHE/.test(s))return "原图未下载或校验失败，请重试";
  if(/scope|SESSION|账号已切换/i.test(s))return "账号连接已变化";
  if(/档案已变化|重新读取|STALE/i.test(s))return "内容又有更新，请重新核对";
  if(/READBACK/i.test(s))return "写入后未能核实，请重新检查";
  return "未能确认同步结果，请重试";
};
export function SyncInbox({issue,revision,busy,ready,connecting=!ready,reconnect,blockedMedia=[],inspect,sync,choose,proveMedia,mergeMedia}:Props){
  const [open,setOpen]=useState(false);
  const [page,setPage]=useState(0);
  const [refresh,setRefresh]=useState(0);
  const [report,setReport]=useState<MigrationReview|null>(null);
  const [error,setError]=useState("");
  const [reading,setReading]=useState(false);
  const [applying,setApplying]=useState(false);
  const [choices,setChoices]=useState<Record<string,Selection>>({});
  const [failures,setFailures]=useState<Record<string,string>>({});
  const [progress,setProgress]=useState("");
  const [notice,setNotice]=useState("");
  const [proofs,setProofs]=useState<Record<string,MediaProofReceipt>>({});
  const [proofId,setProofId]=useState("");
  const proofGeneration=useRef(0);
  const drawer=useRef<HTMLDialogElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const service=useRef(inspect);service.current=inspect;
  const writeLock=useRef(false);
  useEffect(()=>{
    if(!open)return;
    const dialog=drawer.current;
    dialog?.showModal();
    return ()=>{dialog?.close();trigger.current?.focus();};
  },[open]);
  useEffect(()=>{
    if(!open)return;
    let current=true;
    setError("");setReading(true);
    if(!ready){setReading(false);return;}
    void service.current(page*100).then(result=>{
      if(!current)return;
      if(page&& !result.items.length){setPage(0);return;}
      setReport(result);
      setChoices(prev=>Object.fromEntries(Object.entries(prev).filter(([id,s])=>result.items.some(i=>
        i.id===id&&selectable(i)&&i.localRevision===s.item.localRevision&&i.remoteRevision===s.item.remoteRevision))));
    }).catch(()=>{if(current)setError("未读到本次云端差异，可重新检查。");})
    .finally(()=>{if(current)setReading(false);});
    return ()=>{current=false;};
  },[open,ready,page,refresh,revision]);
  useEffect(()=>{
    proofGeneration.current++;
    setProofs({});setProofId("");
    return ()=>{proofGeneration.current++;};
  },[open,ready,page,refresh,revision]);
  async function inspectOriginals(item:MigrationReviewItem){
    if(!proveMedia||proofId||writeLock.current||busy)return;
    const generation=proofGeneration.current;
    setProofId(item.id);
    try{
      const proof=await proveMedia(item);
      if(generation===proofGeneration.current)setProofs(previous=>({...previous,[item.id]:proof}));
    }catch{
      if(generation===proofGeneration.current)setProofs(previous=>({...previous,[item.id]:{state:"unverified",reason:"bytes"}}));
    }finally{if(generation===proofGeneration.current)setProofId("");}
  }
  async function confirmOriginalUnion(item:MigrationReviewItem){
    const receipt=proofs[item.id];
    if(!mergeMedia||receipt?.state!=="verified"||!receipt.proofToken||writeLock.current||busy||proofId)return;
    writeLock.current=true;setApplying(true);setNotice("");setError("");
    try{
      await mergeMedia(item,receipt.proofToken);
      setNotice("原件已按校验结果完整保留，修复完成。");
      setChoices(old=>Object.fromEntries(Object.entries(old).filter(([id])=>id!==item.id)));
    }catch(error){setNotice(failureText(error));}
    finally{writeLock.current=false;setApplying(false);setRefresh(value=>value+1);}
  }
  async function apply(){
    if(writeLock.current||busy)return;
    writeLock.current=true;setApplying(true);setError("");setNotice("");
    try{
      const selected=Object.values(choices);
      if(selected.length){
        const errors:Record<string,string>={};let done=0;
        for(const {item,side} of selected){
          setProgress(`正在处理 ${done+Object.keys(errors).length+1}/${selected.length}：${item.title}`);
          try{await choose(item,side);done++;}catch(e){errors[item.id]=failureText(e);}
        }
        setFailures(errors);setChoices({});
        setNotice(`已采用 ${done} 条`+(Object.keys(errors).length?`，${Object.keys(errors).length} 条未确认；下方可查看原因。`:"。"));
      }
      else if(!await sync())return;
      setRefresh(n=>n+1);
    }catch(e){setRefresh(n=>n+1);setNotice(failureText(e));}
    finally{writeLock.current=false;setApplying(false);setProgress("");}
  }
  const isBusy=busy||applying||Boolean(proofId);
  const selectedCount=Object.keys(choices).length;
  const candidates=report?.items.filter(selectable)??[];
  // An unverified original conflict is not eligible for a bulk side-choice.
  // Explicit manual choices still exist and use the normal revision guard.
  const bulkCandidates=candidates.filter(item=>item.action==="conflict"&&item.evidence!=="media");
  const pick=(item:MigrationReviewItem,side:"cloud"|"local")=>setChoices(prev=>({...prev,[item.id]:{item,side}}));
  function start(){setPage(0);setReport(null);setChoices({});setFailures({});setNotice("");setOpen(true);}
  return <>
    <button type="button" ref={trigger} className="v3-inbox-trigger" aria-haspopup="dialog" aria-expanded={open} data-attention={issue?true:undefined}
      aria-label={issue?issue.label+"，查看同步明细":"查看账号同步状态"} onClick={start}>
      {issue?<CloudDownload size={14}/>:<Cloud size={14}/>}<span>{issue?.label??(ready?"同步状态":connecting?"连接中":"未连接")}</span>
    </button>
    {open&&createPortal(<dialog ref={drawer} className="v3-sync-inbox" aria-labelledby="v3-sync-inbox-heading"
      onCancel={e=>{e.preventDefault();if(!writeLock.current)setOpen(false);}} onClick={e=>{if(!writeLock.current&&e.target===e.currentTarget){const b=e.currentTarget.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)setOpen(false);}}}>
      <header><div><small>账号云端</small><h2 id="v3-sync-inbox-heading">档案同步</h2></div><button type="button" disabled={applying} autoFocus aria-label="关闭同步明细" onClick={()=>setOpen(false)}><X size={18}/></button></header>
      <section className="v3-inbox-body" aria-busy={reading}>
        {issue&&<p className="v3-inbox-summary">{issue.detail}</p>}
        {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
        {!ready?(connecting?<p role="status">正在连接当前账号的云端。</p>:!issue&&<p role="status">尚未连接账号云端。</p>):reading&&!report?<p role="status">正在读取本机和云端档案…</p>:report&&<>
          <h3>{report.total?`有差异的档案 · ${report.total}`:"当前没有档案内容差异"}</h3>
          {bulkCandidates.length>1&&<div className="v3-inbox-actions"><button type="button" disabled={isBusy||reading} onClick={()=>setChoices(Object.fromEntries(bulkCandidates.map(item=>[item.id,{item,side:"cloud" as const}])))}>{bulkCandidates.length===candidates.length?(report.truncated||page?"本页":"全部")+"采用云端":"采用可批量选择的云端版本"}（{bulkCandidates.length}）</button></div>}
          {report.items.map(item=><details key={item.id}><summary><span>{item.title}{!!item.differingFields.length&&<small className="v3-inbox-difference-fields" style={{display:"block",fontWeight:400,overflowWrap:"anywhere"}}>差异：{item.differingFields.map(field=>fieldNames[field]??"其他记录字段").join("、")}</small>}</span><SemanticLabel tone={blockedMedia.includes(item.id)||item.action==="unbased-divergence"||item.action==="defer-absence"?"attention":item.action==="conflict"?"danger":"accent"}>{blockedMedia.includes(item.id)?"图片待核验":captions[item.action]}</SemanticLabel></summary>
            <p>{explainSyncItem(item)}</p>
            {blockedMedia.includes(item.id)&&<p>原图未同步。档案已保留，可重试。</p>}
            <p className="v3-inbox-times">本机 {item.localPresent?formatTime(item.localModifiedAt):"无记录"}<br/>云端 {item.remotePresent?formatTime(item.remoteModifiedAt):"无记录"}（北京时间）</p>
            {!!item.differences?.length&&<dl>{item.differences.map(d=><div key={d.field}><dt>{fieldNames[d.field]??d.field}</dt><dd><small>本机</small>{d.local}</dd><dd><small>云端</small>{d.cloud}</dd></div>)}</dl>}
            {proveMedia&&item.action==="unbased-divergence"&&item.evidence==="media"&&<>
              <div className="v3-inbox-actions"><button type="button" disabled={isBusy||reading} onClick={()=>void inspectOriginals(item)}>{proofId===item.id?"正在校验图片原件…":"核对图片原件（只读）"}</button></div>
              {proofs[item.id]&&<p role="status">{(()=>{
                const p=proofs[item.id];
                if(p.state==="unverified")return "未能证明所有原件一致或可无损合并。两端原件继续保留，未修改任何档案。";
                return `原件已校验：共有 ${p.shared}，本机独有 ${p.localOnly}，云端独有 ${p.cloudOnly}。`+
                  (p.cloudPreservesAll?"云端可完整保留两端原件及可见信息；仍需本人明确确认。":"已生成保留双方原件的合并预览；暂不覆盖任何一端。");
              })()}</p>}
              {mergeMedia&&proofs[item.id]?.state==="verified"&&proofs[item.id]?.proofToken&&
                <div className="v3-inbox-actions"><button type="button" disabled={isBusy||reading} onClick={()=>void confirmOriginalUnion(item)}>确认无损合并</button></div>}
            </>}
            {failures[item.id]&&<p role="alert">{failures[item.id]}</p>}
            {selectable(item)&&<div className="v3-inbox-actions"><button disabled={isBusy||reading} aria-pressed={choices[item.id]?.side==="cloud"} onClick={()=>pick(item,"cloud")}>采用云端版本</button><button disabled={isBusy||reading} aria-pressed={choices[item.id]?.side==="local"} onClick={()=>pick(item,"local")}>保留本机版本</button></div>}
          </details>)}
          {(page>0||report.truncated)&&<div className="v3-inbox-actions"><button disabled={page===0||isBusy} onClick={()=>setPage(page-1)}>上一页</button><span>第 {page+1} 页</span><button disabled={!report.truncated||isBusy} onClick={()=>setPage(page+1)}>下一页</button></div>}
        </>}
      </section>
      <footer>{progress?<p role="status">{progress}</p>:!ready&&reconnect?<div className="v3-inbox-actions"><button className="is-primary" disabled={connecting} onClick={reconnect}>{connecting?"正在连接…":"重新连接"}</button></div>:selectedCount?<><p>已选 {selectedCount} 条：采用云端 {Object.values(choices).filter(s=>s.side==="cloud").length} 条，保留本机 {Object.values(choices).filter(s=>s.side==="local").length} 条。</p><div className="v3-inbox-actions"><button disabled={isBusy} onClick={()=>setChoices({})}>取消选择</button><button className="is-primary" disabled={isBusy||reading} onClick={()=>void apply()}>确认采用</button></div></>:<div className="v3-inbox-actions">
        <button disabled={isBusy||reading||!ready} onClick={()=>{setNotice("");setRefresh(n=>n+1);}}>重新检查</button>
        <button className="is-primary" disabled={isBusy||!ready} onClick={()=>void apply()}>{isBusy?"正在同步…":"同步无需确认的改动"}</button>
      </div>}</footer>
    </dialog>,trigger.current?.closest(".v3-workspace-shell")??document.body)}
  </>;
}
