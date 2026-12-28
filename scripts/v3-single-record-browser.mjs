import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
try {
const page=await browser.newPage({viewport:{width:390,height:844}});
const origin="http://127.0.0.1:5173";
await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
await page.route("**/live-memory/test-single-sync.html",r=>r.fulfill({contentType:"text/html; charset=utf-8",body:`<div id="app"></div><script type="module">
import React from "/live-memory/node_modules/.vite/deps/react.js";
import ReactDOM from "/live-memory/node_modules/.vite/deps/react-dom_client.js";
import {CardCloudReviewAction,RecordSyncCheck} from "/live-memory/src/ui/real/RecordSyncCheck.tsx";
import {V3ArchiveCollections} from "/live-memory/src/ui/real/V3ArchiveCollections.tsx";
import {IndexedDbRecordRepository} from "/live-memory/src/infrastructure/indexedDb/recordRepository.ts";
import {IndexedDbRevisionLedger} from "/live-memory/src/infrastructure/indexedDb/revisionLedger.ts";
import {latestHistoryRecoveryBackup} from "/live-memory/src/infrastructure/indexedDb/historyRecoveryBackup.ts";
import {V3SyncRuntime} from "/live-memory/src/infrastructure/createV3SyncRuntime.ts";
import {setStorageScope} from "/live-memory/src/storage.ts";
import {blankRecord} from "/live-memory/src/seeds.ts";
const scope="single-fixture",identity="synthetic-cloud",id="concert-fixture";
setStorageScope(scope);
const local=new IndexedDbRecordRepository(scope);
const ledger=await IndexedDbRevisionLedger.create(scope,"secure-account",identity);
const old={...blankRecord(),id,title:"旧版网页",date:"2026-09-27",seat:"网页座位"};
const other={...old,id:"other-fixture",title:"无关演出"};
const current={...old,title:"新版 App",seat:"云端座位"};
await local.insertMissingAtomic((await local.list()).length?[]:[old,other]);
let checks=0,writes=0;
const cloud={provider:"secure-account",accountScope:scope,identity,includeMedia:true,writerMode:async()=>"v3",
readSecureRecord:async wanted=>{checks++;return [current,other].filter(record=>record.id===wanted).map(record=>({record:structuredClone(record),serverRevision:"4"}))[0]},
listForSync:async()=>{throw Error("Unrequested full inventory")},
prepareIncoming:async row=>row,compareAndSwap:async()=>{writes++;throw Error("cloud write blocked")}};
const runtime=new V3SyncRuntime(local,cloud,ledger);
window.proof=async()=>({checks,writes,cloud:current.title,title:(await local.list()).find(row=>row.id===id).title,backup:(await latestHistoryRecoveryBackup(scope))?.records.map(row=>row.title)});
function App(){
 const [menu,setMenu]=React.useState(null);
 const [card,setCard]=React.useState(null);
 const [rows,setRows]=React.useState(window.initialRows);
 const h=React.createElement;
 return h(React.Fragment,null,
  h(V3ArchiveCollections,{mode:"票夹",records:rows,onOpen:row=>setCard({id:row,preview:false}),onOpenMenu:row=>setMenu(row)}),
  menu&&h(CardCloudReviewAction,{onOpen:()=>{setCard({id:menu.id,preview:true});setMenu(null)}}),
  card&&h(RecordSyncCheck,{inspectOnOpen:card.preview,inspect:async()=>(await runtime.review(card.id)).items[0]??null,
  accept:async item=>{const outcome=await runtime.acceptRecordCloudVersion(item);setRows(await local.list());return outcome}}));}
window.initialRows=await local.list();
ReactDOM.createRoot(document.getElementById("app")).render(React.createElement(App));</script>`}));
await page.goto(process.env.V3_SINGLE_RECORD_TEST_URL||"http://127.0.0.1:5173/live-memory/test-single-sync.html");
const card=page.locator(".v3-collection-wallet[data-v3-record-id=concert-fixture]");
await card.getByRole("heading",{name:"旧版网页"}).waitFor({timeout:12000});
assert.equal(await page.evaluate(async()=> (await window.proof()).checks),0);
await card.getByRole("button",{name:"更多操作 旧版网页"}).click();
await page.getByRole("menuitem",{name:"核对云端版本"}).click();
await page.locator(".v3-sync-field-comparison").getByText("旧版网页").waitFor();
await page.locator(".v3-sync-field-comparison").getByText("新版 App").waitFor();
assert.deepEqual(await page.evaluate(async()=>window.proof()),{checks:1,writes:0,cloud:"新版 App",title:"旧版网页",backup:undefined});
await page.getByRole("button",{name:"关闭对照"}).click();
await page.getByRole("button",{name:"核对云端版本"}).click();
await page.getByRole("button",{name:"确认用云端更新本条"}).click();
await page.getByText("已用云端内容更新这条网页档案。").waitFor();
await card.getByRole("heading",{name:"新版 App"}).waitFor();
await page.reload();
await card.getByRole("heading",{name:"新版 App"}).waitFor();
await page.getByRole("heading",{name:"无关演出"}).waitFor();
assert.deepEqual(await page.evaluate(async()=>window.proof()),{checks:0,writes:0,cloud:"新版 App",title:"新版 App",backup:undefined});
console.log("Edge wallet card review: one verified record adopted in IndexedDB, no cloud write or backup.");
// The following fixture covers the separate, explicit legacy recovery/backup tool.
await page.route("**/live-memory/test-batch-sync.html",r=>r.fulfill({contentType:"text/html; charset=utf-8",body:`<div id="app"></div><script type="module">
import React from "/live-memory/node_modules/.vite/deps/react.js";
import ReactDOM from "/live-memory/node_modules/.vite/deps/react-dom_client.js";
import {HistoryRecovery} from "/live-memory/src/ui/system/HistoryRecovery.tsx";
import {setStorageScope} from "/live-memory/src/storage.ts";
import {saveHistoryRecoveryBackup,latestHistoryRecoveryBackup} from "/live-memory/src/infrastructure/indexedDb/historyRecoveryBackup.ts";
setStorageScope("fixture");
window.accepted=[];
window.readBackup=()=>latestHistoryRecoveryBackup("fixture");
const items=Array.from({length:13},(_,i)=>({id:"event-"+i,title:"Concert "+i,action:"unbased-divergence",localRevision:"l",remoteRevision:"r"}));
ReactDOM.createRoot(document.getElementById("app")).render(React.createElement(HistoryRecovery,{
items,
apply:async selected=>{await saveHistoryRecoveryBackup("fixture",selected);window.accepted=selected;return {updated:selected.length,pending:0};}
}));</script>`}));
await page.goto("http://127.0.0.1:5173/live-memory/test-batch-sync.html");
assert.ok(await page.getByRole("button",{name:"用云端更新选中的 0 条"}).isDisabled());
await page.getByRole("checkbox",{name:"全选缺少同步记录的 13 条"}).check();
await page.getByRole("checkbox",{name:"Concert 0",exact:true}).uncheck();
assert.deepEqual(await page.evaluate(()=>window.accepted),[]);
await page.getByRole("button",{name:"用云端更新选中的 12 条"}).click();
await page.getByText("已更新 12 条网页档案。").waitFor();
assert.equal(await page.evaluate(async()=>(await window.readBackup()).records.length),12);
assert.equal(await page.evaluate(()=>window.accepted.some(x=>x.id==="event-0")),false);
console.log("Edge batch review: 13 selectable, no default approval, subset only, local IndexedDB backup read back.");
} finally {await browser.close()}
