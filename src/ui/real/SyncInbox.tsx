import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Cloud, CloudDownload, X } from "lucide-react";
import type { MigrationReview,MigrationReviewItem } from "../../core/application/reviewMigrationReadOnly";
import type { SyncStatusMessage } from "../../core/application/auditSyncReadOnly";
import "./syncInbox.css";

const fieldNames:Record<string,string>={title:"演出名称",date:"日期",time:"时间",city:"城市",venue:"场馆",address:"地址",coordinates:"坐标",artists:"艺人",lineup:"阵容",price:"票价",publicPriceRange:"票价范围",seat:"座位",companions:"同行人",tags:"标签",note:"备注",setlist:"歌单",sourceChannel:"购买平台",sourceUrl:"来源链接",media:"图片",mediaTombstones:"图片删除记录",status:"观看状态",recordState:"场次状态",deletedAt:"回收站状态",favorite:"收藏",category:"演出类型",colors:"配色",importConfidence:"导入信息",ticketPlatform:"票务平台",tourName:"巡演主题"};
const captions:Record<MigrationReviewItem["action"],string>={"push-new":"待上传 · 本机新增","pull-new":"待下载 · 云端新增",push:"待上传 · 本机已更新",pull:"待下载 · 云端已更新",conflict:"两端均有修改","unbased-divergence":"需选择版本","defer-absence":"一端缺少记录"};
export function explainSyncItem(item:MigrationReviewItem){
  if(item.evidence==="deletion")return "两端的移除状态不同，需确认这场演出是否保留。";
  if(item.evidence==="media")return "两端的图片原件或删除记录不同，自动覆盖可能丢失图片。";
  if(item.evidence==="near")return "两端编辑相隔不超过 5 分钟；请对照下列字段选择版本。";
  if(item.evidence==="local-newer")return "本机时间较新，但没有共同同步记录；请选择是否上传本机内容。";
  if(item.evidence==="clock-unknown")return "缺少可靠的编辑时间，无法用时间判断先后。";
  if(item.reason?.startsWith("cloud-edit-clearly-newer"))return "云端编辑时间比本机晚超过 5 分钟，采用云端更新。";
  if(item.reason==="local-edit-clearly-newer")return "本机编辑时间比云端晚超过 5 分钟，采用本机更新。";
  switch(item.action){
    case "push-new":return "仅本机有这场演出。";
    case "pull-new":return "仅云端有这场演出。";
    case "pull":return "从上次同步以来，只有云端内容改变。";
    case "push":return "从上次同步以来，只有本机内容改变。";
    case "conflict":return "两端都修改了上次同步的内容，无法自动选择版本。";
    case "unbased-divergence":return "尚无共同同步记录；现有内容与时间不能确认应保留哪一端。";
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
};
export function SyncInbox({issue,revision,busy,ready,connecting=!ready,reconnect,blockedMedia=[],inspect,sync,choose}:Props){
  const [open,setOpen]=useState(false);
  const [page,setPage]=useState(0);
  const [refresh,setRefresh]=useState(0);
  const [report,setReport]=useState<MigrationReview|null>(null);
  const [error,setError]=useState("");
  const [reading,setReading]=useState(false);
  const [applying,setApplying]=useState(false);
  const [choice,setChoice]=useState<{item:MigrationReviewItem;side:"local"|"cloud"}|null>(null);
  const [notice,setNotice]=useState("");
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
    setReport(null);setError("");setReading(true);setChoice(null);
    if(!ready){setReading(false);return;}
    void service.current(page*100).then(result=>{
      if(!current)return;
      if(page&& !result.items.length){setPage(0);return;}
      setReport(result);
    }).catch(()=>{if(current)setError("未读到本次云端差异，可重新检查。");})
    .finally(()=>{if(current)setReading(false);});
    return ()=>{current=false;};
  },[open,ready,page,refresh,revision]);
  async function apply(){
    if(writeLock.current||busy)return;
    writeLock.current=true;setApplying(true);setError("");setNotice("");
    try{
      if(choice){await choose(choice.item,choice.side);setNotice("已采用所选版本。");setChoice(null);}
      else if(!await sync())return;
      setRefresh(n=>n+1);
    }catch{setChoice(null);setRefresh(n=>n+1);setNotice("档案或连接已变化。已重新检查，未强制覆盖档案。");}
    finally{writeLock.current=false;setApplying(false);}
  }
  const isBusy=busy||applying;
  return <>
    <button type="button" ref={trigger} className="v3-inbox-trigger" aria-haspopup="dialog" aria-expanded={open} data-attention={issue?true:undefined}
      aria-label={issue?issue.label+"，查看同步明细":"查看账号同步状态"} onClick={()=>{setPage(0);setNotice("");setOpen(true);}}>
      {issue?<CloudDownload size={14}/>:<Cloud size={14}/>}<span>{issue?.label??(ready?"同步状态":connecting?"连接中":"未连接")}</span>
    </button>
    {open&&createPortal(<dialog ref={drawer} className="v3-sync-inbox" aria-labelledby="v3-sync-inbox-heading"
      onCancel={e=>{e.preventDefault();setOpen(false);}} onClick={e=>{if(e.target===e.currentTarget){const b=e.currentTarget.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)setOpen(false);}}}>
      <header><div><small>账号云端</small><h2 id="v3-sync-inbox-heading">档案同步</h2></div><button type="button" autoFocus aria-label="关闭同步明细" onClick={()=>setOpen(false)}><X size={18}/></button></header>
      <section className="v3-inbox-body" aria-busy={reading}>
        {issue&&<p className="v3-inbox-summary">{issue.detail}</p>}
        {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
        {!ready?(connecting?<p role="status">正在连接当前账号的云端。</p>:!issue&&<p role="status">尚未连接账号云端。</p>):reading?<p role="status">正在读取本机和云端档案…</p>:report&&<>
          <h3>{report.total?`有差异的档案 · ${report.total}`:"当前没有档案内容差异"}</h3>
          {report.items.map(item=><details key={item.id}><summary><span>{item.title}</span><small>{blockedMedia.includes(item.id)?"图片待核验":captions[item.action]}</small></summary>
            <p>{explainSyncItem(item)}</p>
            {blockedMedia.includes(item.id)&&<p>上次同步未能读取或保存这场演出的原图。原档案保留，可重新同步。</p>}
            <p className="v3-inbox-times">本机 {item.localPresent?formatTime(item.localModifiedAt):"无记录"}<br/>云端 {item.remotePresent?formatTime(item.remoteModifiedAt):"无记录"}（北京时间）</p>
            {!!item.differences?.length&&<dl>{item.differences.map(d=><div key={d.field}><dt>{fieldNames[d.field]??d.field}</dt><dd><small>本机</small>{d.local}</dd><dd><small>云端</small>{d.cloud}</dd></div>)}</dl>}
            {["conflict","unbased-divergence"].includes(item.action)&&item.localRevision&&item.remoteRevision&&<div className="v3-inbox-actions"><button disabled={isBusy} onClick={()=>setChoice({item,side:"cloud"})}>采用云端版本</button><button disabled={isBusy} onClick={()=>setChoice({item,side:"local"})}>保留本机版本</button></div>}
          </details>)}
          {(page>0||report.truncated)&&<div className="v3-inbox-actions"><button disabled={page===0||isBusy} onClick={()=>setPage(page-1)}>上一页</button><span>第 {page+1} 页</span><button disabled={!report.truncated||isBusy} onClick={()=>setPage(page+1)}>下一页</button></div>}
        </>}
      </section>
      <footer>{!ready&&reconnect?<div className="v3-inbox-actions"><button className="is-primary" disabled={connecting} onClick={reconnect}>{connecting?"正在连接…":"重新连接"}</button></div>:choice?<><p>确认用{choice.side==="cloud"?"云端版本替换本机":"本机版本替换云端"}的「{choice.item.title}」？</p><div className="v3-inbox-actions"><button disabled={isBusy} onClick={()=>setChoice(null)}>取消</button><button className="is-primary" disabled={isBusy} onClick={()=>void apply()}>确认采用</button></div></>:<div className="v3-inbox-actions">
        <button disabled={isBusy||reading||!ready} onClick={()=>{setNotice("");setRefresh(n=>n+1);}}>重新检查</button>
        <button className="is-primary" disabled={isBusy||!ready} onClick={()=>void apply()}>{isBusy?"正在同步…":"同步可自动处理的改动"}</button>
      </div>}</footer>
    </dialog>,trigger.current?.closest(".v3-workspace-shell")??document.body)}
  </>;
}
