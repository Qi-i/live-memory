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
} finally {await browser.close()}
