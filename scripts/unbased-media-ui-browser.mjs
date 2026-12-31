import assert from "node:assert/strict";
import {build} from "esbuild";
import {chromium} from "playwright";
import {createServer} from "node:http";
const fixture=`
import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {SyncInbox} from "./src/ui/real/SyncInbox";
const initial=["one","two","three"].map(id=>({id,title:"Synthetic "+id,action:"unbased-divergence",evidence:"media",
  localPresent:true,remotePresent:true,localRevision:"local-"+id,remoteRevision:"remote-"+id,differingFields:["media"]}));
let merge=0,proofs=0,manual=0;
function Root(){
  const [items,setItems]=useState(initial),[generation,refresh]=useState(0),[scope,switchOwner]=useState("A");
  window.switchOwner=()=>switchOwner("B");
  window.state=()=>({merge,proofs,manual,remaining:items.length});
  return <main className="v3-workspace-shell"><SyncInbox key={scope} ready={true} busy={false}
    revision={generation} issue={null} inspect={async()=>({total:items.length,displayed:items.length,items,truncated:false})}
    sync={async()=>false} choose={async()=>{manual++;}}
    proveMedia={async item=>{proofs++;if(item.id==="one")return {state:"verified",shared:1,localOnly:1,cloudOnly:1,cloudPreservesAll:false,proofToken:"synthetic-confirm"};
      if(item.id==="two")return {state:"unverified",reason:"bytes"};
      return new Promise(resolve=>window.finishOld=()=>resolve({state:"verified",shared:1,localOnly:0,cloudOnly:1,cloudPreservesAll:true,proofToken:"old-owner"}));}}
    mergeMedia={async(item,token)=>{if(token!=="synthetic-confirm"||item.id!=="one")throw Error("wrong proof");merge++;
      setItems(v=>v.filter(x=>x.id!==item.id));refresh(v=>v+1);}}/></main>;
}
createRoot(document.getElementById("root")).render(<Root/>);
`;
const code=(await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,loader:{".css":"empty"},define:{"import.meta.env":"{}"},format:"iife"})).outputFiles[0].text;
const server=createServer((req,res)=>{res.setHeader("content-type",req.url==="/app.js"?"application/javascript":"text/html");res.end(req.url==="/app.js"?code:"<html><div id='root'></div><script src='/app.js'></script></html>");});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
try{
  const page=await browser.newPage();let external=0;
  await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():(external++,r.abort()));
  await page.goto(origin);await page.getByRole("button",{name:"查看账号同步状态"}).click();
  let dialog=page.getByRole("dialog",{name:"档案同步"});
  await dialog.getByRole("heading",{name:"有差异的档案 · 3"}).waitFor();
  assert.equal(await dialog.getByRole("button",{name:/全部采用云端/}).count(),0);
  const one=dialog.locator("details").filter({hasText:"Synthetic one"});
  assert.equal(await one.locator("summary").getByText("差异：图片").isVisible(),true);
  await one.locator("summary").click();await one.getByRole("button",{name:"核对图片原件（只读）"}).click();
  await one.getByRole("button",{name:"确认无损合并"}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.state()),{merge:0,proofs:1,manual:0,remaining:3});
  await one.getByRole("button",{name:"确认无损合并"}).click();
  await dialog.getByRole("heading",{name:"有差异的档案 · 2"}).waitFor();
  await dialog.getByText("原件已按校验结果完整保留，修复完成。").waitFor();
  const two=dialog.locator("details").filter({hasText:"Synthetic two"});
  await two.locator("summary").click();await two.getByRole("button",{name:"核对图片原件（只读）"}).click();
  await two.getByText(/未能证明所有原件一致/).waitFor();
  assert.equal(await two.getByRole("button",{name:"确认无损合并"}).count(),0);
  const three=dialog.locator("details").filter({hasText:"Synthetic three"});
  await three.locator("summary").click();await three.getByRole("button",{name:"核对图片原件（只读）"}).click();
  await page.evaluate(()=>{window.switchOwner();});
  await page.waitForFunction(()=>!document.querySelector("dialog[open]"));
  await page.evaluate(()=>{window.finishOld();});
  await page.getByRole("button",{name:"查看账号同步状态"}).click();
  dialog=page.getByRole("dialog",{name:"档案同步"});await dialog.getByRole("heading",{name:"有差异的档案 · 2"}).waitFor();
  assert.equal(await dialog.getByRole("button",{name:"确认无损合并"}).count(),0);
  assert.deepEqual(await page.evaluate(()=>window.state()),{merge:1,proofs:3,manual:0,remaining:2});
  assert.equal(external,0);
  console.log("Actual Edge Inbox: no blanket original choice; read-only preview; explicit one merge with visible receipt; unverifiable path has no merge; old-owner completion discarded; external requests zero.");
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
