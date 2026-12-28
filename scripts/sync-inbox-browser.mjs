import assert from "node:assert/strict";
import {build} from "esbuild";
import {chromium} from "playwright";
import {createServer} from "node:http";
const fixture=`
import React,{useEffect,useState} from "react";import {createRoot} from "react-dom/client";
import {SyncInbox} from "./src/ui/real/SyncInbox";
import {useCloudReconnect} from "./src/ui/real/useCloudReconnect";
import {synchronizeRecords} from "./src/core/application/synchronizeRecords";
import {reviewMigrationReadOnly} from "./src/core/application/reviewMigrationReadOnly";
import {auditSyncReadOnly,describeSyncAudit,describeSyncRun} from "./src/core/application/auditSyncReadOnly";
import {applyRemoteAgainstLive} from "./src/core/sync/applyRemote";
function AndroidToWebFixture(){
  const [count,setCount]=useState(0),[issue,setIssue]=useState(null),[blocked,setBlocked]=useState([]);
  const [state]=useState(()=>{
    const prev={id:"event",title:"手机改过的演出",date:"2026-12-09",media:[],venue:"原场馆",createdAt:"2026-08-01T00:00:00Z",updatedAt:"2026-12-10T00:00:00Z"};
    const phone={...prev,venue:"手机的新场馆",updatedAt:"2026-12-17T00:07:00Z",media:[
      {id:"poster",recordId:"event",kind:"poster",src:"",storagePath:"fixture/event/poster",createdAt:"2026-12-17T00:06:00Z",updatedAt:"2026-12-17T00:06:00Z"}]};
    const all=[phone,...Array.from({length:13},(_,i)=>({...prev,id:"new-"+i,title:"云端演出 "+i}))];
    let cache=[prev];const baselines=new Map();let uploads=0,failOne=location.pathname.endsWith("-blocked");
    const local={scope:"test",list:async()=>structuredClone(cache),applyRemoteIfUnchanged:async(snapshot,incoming,opts)=>{
      const accepted=applyRemoteAgainstLive(snapshot,incoming,cache,opts);cache=accepted.records;return accepted;}};
    const cloud={accountScope:"test",provider:"secure-account",identity:"synthetic",includeMedia:true,
      list:async()=>all.map(record=>({record,serverRevision:"2"})),
      prepareIncoming:async row=>{if(row.id==="event"&&failOne){failOne=false;throw Error("V3_ACCOUNT_MEDIA_DOWNLOAD_FAILED");} return row;},
      compareAndSwap:async()=>{uploads++;throw Error("unexpected upload")}};
    const ledger={read:id=>baselines.get(id),acknowledge:entries=>entries.forEach(entry=>baselines.set(entry.id,entry.revision))};
    window.observe=()=>({venue:cache.find(r=>r.id==="event").venue,records:cache.length,uploads,receipts:baselines.size});
    return {local,cloud,ledger,now:Date.parse("2026-12-18T00:00:00Z")};
  });
  const {local,cloud,ledger,now}=state;
  const audit=async()=>setIssue(describeSyncAudit(await auditSyncReadOnly(local,cloud,ledger,now)));
  useEffect(()=>{void audit()},[]);
  return <main className="v3-workspace-shell"><SyncInbox ready busy={false} revision={count} issue={issue} blockedMedia={blocked}
    inspect={async()=>reviewMigrationReadOnly(local,cloud,ledger,undefined,now)}
    sync={async()=>{const result=await synchronizeRecords(local,cloud,ledger,{webClock:now,newRecordPolicy:"both"});
      setIssue(describeSyncRun(result));setBlocked(result.mediaDeferredIds??[]);setCount(v=>v+1);return true;}}
    choose={async()=>{throw Error("no manual merge expected");}}/></main>;
}
function Fixture(){
const [rows,setRows]=useState([
{id:"old",title:"跨日样本",action:"pull",reason:"cloud-edit-clearly-newer-no-baseline",localPresent:true,remotePresent:true,differingFields:["venue"],localModifiedAt:"2026-12-10T20:00:00+08:00",remoteModifiedAt:"2026-12-17T20:07:00+08:00",differences:[{field:"venue",local:"旧场馆",cloud:"新场馆"}]},
{id:"dual",title:"同时修改样本",action:"conflict",evidence:"near",localRevision:"l",remoteRevision:"r",localPresent:true,remotePresent:true,differingFields:["title"],differences:[{field:"title",local:"本机名字",cloud:"云端名字"}]}
]);
window.fixtureRows=rows;
return <main className="v3-workspace-shell"><h1>城市</h1><SyncInbox ready busy={false} revision={rows.length}
issue={rows.length?{label:"待同步",detail:"有待处理的演出"}:null}
inspect={async()=>({total:rows.length,displayed:rows.length,items:rows,truncated:false})}
sync={async()=>{setRows(rows.filter(r=>r.action==="conflict"));return true}}
choose={async(item,side)=>{if(side!=="cloud" || item.remoteRevision!=="r")throw Error("bad choice");setRows(rows.filter(r=>r.id!==item.id))}}/></main>
}
function ReconnectFixture(){
const offline=location.pathname.startsWith("/offline");
const {connection,attempt,begin,retry}=useCloudReconnect("cached-account");
useEffect(()=>{
  const check=begin();
  if(!navigator.onLine){check.finish("failed",{label:"网络未连接",detail:"本机档案可继续浏览。"});return check.cancel;}
  window.attempts++;
  // This controlled promise exercises events while account verification is pending.
  window.verify=(succeed)=>check.finish(succeed?"ready":"failed",succeed?undefined:{label:"连接中断",detail:"暂未连上云端，本机档案可继续浏览。"});
  if(!offline&&attempt===0)window.verify(false);
  return check.cancel;
},[attempt,begin]);
return <main className="v3-workspace-shell"><h1>本地缓存中的演出</h1><SyncInbox ready={connection?.phase==="ready"} connecting={!connection||connection.phase==="connecting"}
  busy={false} revision={0} issue={connection?.issue??null} reconnect={()=>retry(true)}
  inspect={async()=>({total:0,displayed:0,items:[],truncated:false})} sync={async()=>{throw Error("manual write unexpected")}} choose={async()=>{throw Error("manual write unexpected")}}/></main>;
}
function FiveRows(){
  const [reload,bump]=useState(0);
  const stamp="2026-11-08T12:30:00Z",now=Date.parse("2026-12-21T08:00:00Z");
  const [data]=useState(()=>{
    const raw=Array.from({length:5},(_,i)=>({id:"row"+i,title:"同名演出·郑州站",updatedAt:stamp,
      createdAt:stamp,venue:i<3?"郑州":"旧值",date:"2026-12-21",media:[
        {id:"poster",recordId:"row"+i,kind:"poster",title:"主海报",storagePath:"row"+i+"/poster",src:"",createdAt:stamp,updatedAt:stamp},
      ]}));
    const seat=i=>({id:"seat",recordId:"row"+i,kind:"seat-map",title:"座位图",storagePath:"row"+i+"/seat",src:"",size:726016,createdAt:stamp,updatedAt:stamp});
    raw[0].media.push({...seat(0),size:undefined});raw[2].media.push({...seat(2),storagePath:undefined,size:undefined});
    const cloudRows=raw.map((row,i)=>({...row,venue:i<3&&!location.pathname.endsWith("-all")?"郑州":"云端"+i,media:i<3?[{...row.media[0],size:110592},seat(i)]:row.media}));
    const cache=()=>JSON.parse(localStorage.getItem("inbox-fixture")||"null")??raw;
    const write=list=>localStorage.setItem("inbox-fixture",JSON.stringify(list));
    const map=new Map();let calls=0,downloads=0;
    const local={scope:"fixture",list:async()=>structuredClone(cache()),applyRemoteIfUnchanged:async(before,rows,opt)=>{
      const a=applyRemoteAgainstLive(before,rows,cache(),opt);write(a.records);return a;}};
    const cloud={accountScope:"fixture",identity:"fixture",includeMedia:true,provider:"secure-account",
      list:async()=>cloudRows.map(record=>({record,serverRevision:"1"})),prepareIncoming:async row=>{downloads++;return row;},
      compareAndSwap:async()=>{throw Error("must not upload")}};
    const ledger={read:k=>map.get(k),acknowledge:r=>r.forEach(({id,revision})=>map.set(id,revision))};
    let transient=!location.pathname.endsWith("-all");
    window.fiveState=()=>({rows:cache().map(r=>[r.id,r.venue,r.media.length]),calls,downloads});
    return {local,cloud,ledger,choose:async(item,side)=>{
      calls++;if(side!=="cloud")throw Error("unexpected local write");
      if(item.id==="row4"&&transient){transient=false;throw Error("V3_ACCOUNT_MEDIA_DOWNLOAD_FAILED");}
      const target=cloudRows.find(r=>r.id===item.id);
      await local.applyRemoteIfUnchanged(await local.list(),[target],{includeMedia:true});bump(n=>n+1);}};
  });
  const {local,cloud,ledger}=data;
  return <main className="v3-workspace-shell"><SyncInbox ready busy={false} revision={reload} issue={null}
    inspect={offset=>reviewMigrationReadOnly(local,cloud,ledger,undefined,now,offset)}
    sync={async()=>{await synchronizeRecords(local,cloud,ledger,{webClock:now});bump(n=>n+1);return true;}}
    choose={data.choose}/></main>;
}
const root=createRoot(document.getElementById("root"));
if(location.pathname==="/city")root.render(<Fixture/>);
else if(location.pathname.startsWith("/five"))root.render(<FiveRows/>);
else if(location.pathname.startsWith("/new-poster"))root.render(<AndroidToWebFixture/>);
else{
  let online=!location.pathname.startsWith("/offline");window.attempts=0;
  Object.defineProperty(navigator,"onLine",{get:()=>online,configurable:true});
  window.restoreNetwork=()=>{online=true;window.dispatchEvent(new Event("online"));};
  root.render(<ReconnectFixture/>);
}
`;
const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:"tsx"},outfile:"app.js",bundle:true,jsx:"automatic",write:false,define:{"process.env.NODE_ENV":'"production"'},logLevel:"silent"});
const asset=ext=>built.outputFiles.find(f=>f.path.endsWith(ext)).contents;
const server=createServer((req,res)=>{let url=req.url.split("?")[0];if(url==="/app.js"){res.setHeader("Content-Type","application/javascript");res.end(asset(".js"))}else if(url==="/app.css"){res.setHeader("Content-Type","text/css");res.end(asset(".css"))}else{res.setHeader("Content-Type","text/html; charset=utf-8");res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel=stylesheet href="/app.css"><div id="root"></div><script src="/app.js"></script>')}});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
let browser;try{
browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
const origin="http://127.0.0.1:"+server.address().port;
for(const width of [390,1440]){
const page=await browser.newPage({viewport:{width,height:820}});
await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
await page.goto(origin+"/new-poster");
await page.getByRole("button",{name:"待同步，查看同步明细"}).click();
const realSync=page.getByRole("dialog",{name:"档案同步"});
await realSync.getByText("14 条待从云端下载。",{exact:true}).waitFor();
await realSync.locator("summary").filter({hasText:"手机改过的演出"}).click();
await realSync.getByText("手机的新场馆",{exact:false}).waitFor();
await realSync.getByRole("button",{name:"同步可自动处理的改动"}).click();
await realSync.getByText("当前没有档案内容差异").waitFor();
assert.deepEqual(await page.evaluate(()=>window.observe()),{venue:"手机的新场馆",records:14,uploads:0,receipts:14});
await page.goto(origin+"/new-poster-blocked");
await page.getByRole("button",{name:"待同步，查看同步明细"}).click();
await realSync.getByText("14 条待从云端下载。",{exact:true}).waitFor();
await realSync.getByRole("button",{name:"同步可自动处理的改动"}).click();
await realSync.getByRole("heading",{name:"有差异的档案 · 1"}).waitFor();
await realSync.locator("summary").filter({hasText:"图片待核验"}).click();
await realSync.getByText("上次同步未能读取或保存这场演出的原图。原档案保留，可重新同步。").waitFor();
assert.deepEqual(await page.evaluate(()=>window.observe()),{venue:"原场馆",records:14,uploads:0,receipts:13});
await realSync.getByRole("button",{name:"同步可自动处理的改动"}).click();
await realSync.getByText("当前没有档案内容差异").waitFor();
assert.deepEqual(await page.evaluate(()=>window.observe()),{venue:"手机的新场馆",records:14,uploads:0,receipts:14});
await page.goto(origin+"/city");
const launcher=page.getByRole("button",{name:"待同步，查看同步明细"});await launcher.click();
const dialog=page.getByRole("dialog",{name:"档案同步"});await dialog.locator("summary").filter({hasText:"跨日样本"}).click();
await dialog.getByText("新场馆",{exact:false}).waitFor();await dialog.getByText("旧场馆",{exact:false}).waitFor();
await dialog.getByText(/比本机晚超过 5 分钟/).waitFor();assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
await dialog.getByRole("button",{name:"同步可自动处理的改动"}).click();
await dialog.getByRole("heading",{name:"有差异的档案 · 1"}).waitFor();assert.deepEqual(await page.evaluate(()=>window.fixtureRows.map(x=>x.id)),["dual"]);
await dialog.locator("summary").filter({hasText:"同时修改样本"}).click();
await dialog.getByRole("button",{name:"采用云端版本"}).click();
assert.equal(await page.evaluate(()=>window.fixtureRows.length),1);
await dialog.getByRole("button",{name:"确认采用"}).click();await dialog.getByText("当前没有档案内容差异").waitFor();
assert.equal(page.url(),origin+"/city");await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});
assert.equal(await page.evaluate(()=>document.activeElement.getAttribute("aria-label")),"查看账号同步状态");
await page.close();
}
{
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.goto(origin+"/five");
  const trigger=page.getByRole("button",{name:"查看账号同步状态"});await trigger.click();
  const dialog=page.getByRole("dialog",{name:"档案同步"});
  await dialog.getByRole("heading",{name:"有差异的档案 · 5"}).waitFor();
  assert.equal(await dialog.locator("summary").filter({hasText:"待下载"}).count(),3);
  await dialog.getByRole("button",{name:"同步可自动处理的改动"}).click();
  await dialog.getByRole("heading",{name:"有差异的档案 · 2"}).waitFor();
  assert.equal((await page.evaluate(()=>window.fiveState())).downloads,3);
  await dialog.getByRole("button",{name:"全部采用云端（2）"}).click();
  await dialog.getByRole("button",{name:"确认采用"}).click();
  await dialog.getByText("已采用 1 条，1 条未确认；下方可查看原因。").waitFor();
  await dialog.getByRole("heading",{name:"有差异的档案 · 1"}).waitFor();
  await dialog.locator("summary").click();await dialog.getByText("原图未下载或校验失败，请重试").waitFor();
  await dialog.getByRole("button",{name:"采用云端版本"}).click();await dialog.getByRole("button",{name:"确认采用"}).click();
  await dialog.getByRole("heading",{name:"当前没有档案内容差异"}).waitFor();
  assert.equal((await page.evaluate(()=>window.fiveState())).calls,3);
  await page.reload();await trigger.click();await dialog.getByRole("heading",{name:"当前没有档案内容差异"}).waitFor();
  assert.deepEqual((await page.evaluate(()=>window.fiveState())).rows.filter(r=>r[0]<"row3").map(r=>r[2]),[2,2,2]);
  await page.close();
}
{
  const page=await browser.newPage();
  await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.goto(origin+"/five-all");await page.getByRole("button",{name:"查看账号同步状态"}).click();
  const d=page.getByRole("dialog",{name:"档案同步"});
  await d.getByRole("heading",{name:"有差异的档案 · 5"}).waitFor();
  // Original conflicts cannot inherit a blanket cloud choice. Explicit
  // per-row review still permits a deliberate manual selection.
  assert.equal(await d.getByRole("button",{name:"全部采用云端（5）"}).count(),0);
  for(const row of await d.locator("details").all()){
    await row.locator("summary").click();
    await row.getByRole("button",{name:"采用云端版本"}).click();
  }
  await d.getByRole("button",{name:"确认采用"}).click();
  await d.getByText("已采用 5 条。").waitFor();
  await d.getByRole("heading",{name:"当前没有档案内容差异"}).waitFor();
  assert.equal((await page.evaluate(()=>window.fiveState())).calls,5);
  await page.reload();await page.getByRole("button",{name:"查看账号同步状态"}).click();
  await d.getByRole("heading",{name:"当前没有档案内容差异"}).waitFor();
  console.log("Five same-time entries: one batch confirmation, dialog stays open, zero differences after reload. Partial media failures are retryable without reopening.");
  await page.close();
}
for(const [path,offline] of [["/offline-start",true],["/temporary-api-failure",false]]){
  const page=await browser.newPage({viewport:{width:390,height:820}});
  await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.goto(origin+path);
  await page.getByRole("heading",{name:"本地缓存中的演出"}).waitFor();
  await page.getByRole("button",{name:offline?"网络未连接，查看同步明细":"连接中断，查看同步明细"}).click();
  const dialog=page.getByRole("dialog",{name:"档案同步"});
  await dialog.getByText("本机档案可继续浏览。",{exact:offline}).waitFor();
  assert.equal(await page.evaluate(()=>window.attempts),offline?0:1);
  const button=dialog.getByRole("button",{name:"重新连接"});
  assert.equal(await button.isEnabled(),true);
  if(offline){
    await button.click();
    assert.equal(await page.evaluate(()=>window.attempts),0);
    await page.evaluate(()=>{window.restoreNetwork();window.restoreNetwork();document.querySelector("dialog footer button").click();});
  }else{
    await page.evaluate(()=>{const button=document.querySelector("dialog footer button");button.click();button.click();window.restoreNetwork();});
  }
  await dialog.getByText("正在连接当前账号的云端。").waitFor();
  await page.waitForFunction(count=>window.attempts===count,offline?1:2);
  await page.evaluate(()=>{window.restoreNetwork();window.verify(true);});
  await dialog.getByText("当前没有档案内容差异").waitFor();
  assert.equal(page.url(),origin+path);
  assert.equal(await page.evaluate(()=>window.attempts),offline?1:2);
  await page.close();
}
console.log("Edge sync inbox: 390/1440px; same-page field differences, one-click normal update, explicit concurrent choice, no navigation or overflow, Escape and focus restore.");
console.log("Edge reconnect: cached archive opens offline without WAN work, online or manually retry an API failure in current drawer, duplicate signals start one attempt.");
}finally{if(browser)await browser.close();server.close();}
