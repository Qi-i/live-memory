import { useEffect, useRef, useState } from "react";
import { CloudDownload } from "lucide-react";
import type { MigrationReviewItem } from "../../core/application/reviewMigrationReadOnly";

const labels:Record<string,string>={title:"演出名称",artists:"艺人",lineup:"阵容",date:"日期",time:"时间",venue:"场馆",city:"城市",price:"票价",note:"备注",media:"图片",sourceChannel:"购买平台",seat:"座位",updatedAt:"更新时间"};

export type RecordSyncAcceptance = "updated";
export function CardCloudReviewAction({onOpen}:{onOpen:()=>void}){
  return <button role="menuitem" type="button" onClick={onOpen}>
    <CloudDownload size={16} aria-hidden="true" /> 核对云端版本
  </button>;
}

export function RecordSyncCheck({inspect,accept,inspectOnOpen=false}:{inspect:()=>Promise<MigrationReviewItem|null>;accept:(item:MigrationReviewItem)=>Promise<RecordSyncAcceptance>;inspectOnOpen?:boolean}) {
  const [item,setItem]=useState<MigrationReviewItem|null>(null);
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  const opened=useRef(false);
  async function load(){
    setBusy(true);setItem(null);setStatus("");
    try {
      const result=await inspect();
      if(result?.localRevision&&result.remoteRevision) setItem(result);
      else setStatus(result?"未找到可以对照的同一条云端档案。":"这条档案的网页内容与云端一致。");
    }catch{setStatus("这条档案暂时无法核对，请稍后再试。");}
    finally{setBusy(false);}
  }
  useEffect(()=>{
    if(inspectOnOpen&&!opened.current){
      opened.current=true;
      void load();
    }
  },[inspectOnOpen]);
  async function apply(){
    if(!item||busy)return;
    setBusy(true);setStatus("");
    try {
      await accept(item);
      setItem(null);
      setStatus("已用云端内容更新这条网页档案。");
    }
    catch {setItem(null);setStatus("没有完成更新。档案或连接可能已变化，请重新核对。");}
    finally{setBusy(false);}
  }
  return <section className="v3-detail-sync" aria-label="本条档案同步">
    <button className="v3-settings-action-btn" type="button" disabled={busy} onClick={()=>void load()}>核对云端版本</button>
    {busy&&<p role="status">正在核对或保存这条档案…</p>}
    {status&&<p role="status">{status}</p>}
    {item&&<>
      <div className="v3-sync-field-comparison">{item.differences?.map(diff=><div key={diff.field}><b>{labels[diff.field]||diff.field}</b><div><small>当前网页</small><span>{diff.local}</span></div><div><small>云端</small><span>{diff.cloud}</span></div></div>)}</div>
      <p>确认后，云端内容会替换这条网页档案。</p>
      <div className="v3-detail-sync-actions">
        <button className="v3-settings-action-btn" type="button" disabled={busy} onClick={()=>void apply()}>确认用云端更新本条</button>
        <button className="v3-settings-action-btn" type="button" disabled={busy} onClick={()=>{setItem(null);setStatus("");}}>关闭对照</button>
      </div>
    </>}
  </section>;
}
