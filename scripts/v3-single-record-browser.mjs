import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
try {
const page=await browser.newPage({viewport:{width:390,height:844}});
await page.route("**/live-memory/test-single-sync.html",r=>r.fulfill({contentType:"text/html; charset=utf-8",body:`<div id="app"></div><script type="module">
import React from "/live-memory/node_modules/.vite/deps/react.js";
import ReactDOM from "/live-memory/node_modules/.vite/deps/react-dom_client.js";
import {RecordSyncCheck} from "/live-memory/src/ui/real/RecordSyncCheck.tsx";
window.writes=0;
const item={id:"single-test",localRevision:"l",remoteRevision:"r",differences:[{field:"title",local:"旧版网页",cloud:"新版 App"}]};
ReactDOM.createRoot(document.getElementById("app")).render(React.createElement(RecordSyncCheck,{
inspect:async()=>item,
accept:async x=>{if(x!==item)throw Error("bad snapshot");window.writes++;}
}));</script>`}));
await page.goto(process.env.V3_SINGLE_RECORD_TEST_URL||"http://127.0.0.1:5173/live-memory/test-single-sync.html");
await page.getByRole("button",{name:"核对云端版本"}).click({timeout:12000});
await page.getByText("旧版网页").waitFor();
await page.getByText("新版 App").waitFor();
assert.equal(await page.evaluate(()=>window.writes),0);
await page.getByRole("button",{name:"关闭对照"}).click();
assert.equal(await page.evaluate(()=>window.writes),0);
await page.getByRole("button",{name:"核对云端版本"}).click();
await page.getByRole("button",{name:"确认用云端更新本条"}).click();
await page.getByText("已用云端内容更新这条网页档案。").waitFor();
assert.equal(await page.evaluate(()=>window.writes),1);
console.log("Edge single-record review: both versions visible, cancel leaves data unchanged, confirmation applies only one record");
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
