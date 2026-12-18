import assert from "node:assert/strict";
import {build} from "esbuild";
import {chromium} from "playwright";
import {createServer} from "node:http";
const fixture=`
import React,{useState} from "react";import {createRoot} from "react-dom/client";
import {SyncInbox} from "./src/ui/real/SyncInbox";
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
}; createRoot(document.getElementById("root")).render(<Fixture/>);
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
console.log("Edge sync inbox: 390/1440px; same-page field differences, one-click normal update, explicit concurrent choice, no navigation or overflow, Escape and focus restore.");
}finally{if(browser)await browser.close();server.close();}

