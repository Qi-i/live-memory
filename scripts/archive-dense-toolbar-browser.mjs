import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE});
try{
 for(const width of [2048,1440,390]){
  const ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:"block"});
  await ctx.addInitScript(()=>localStorage.setItem("live-memory-device-only-v1","1"));
  const page=await ctx.newPage();
  await page.goto("http://127.0.0.1:4271/live-memory/?v3-real-workspace=1");
  const toolbar=page.locator("#v3-real-archive-controls");
  await toolbar.waitFor();
  await page.evaluate(async()=>{
   const db=await new Promise((ok,fail)=>{const r=indexedDB.open("echo-archive-v2:device-local",1);r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error);});
   await new Promise((ok,fail)=>{
    const tx=db.transaction("records","readwrite"),date="2026-09-27T00:00:00.000Z";
    for(let i=0;i<18;i++)tx.objectStore("records").put({schemaVersion:2,id:"density-"+i,title:i===0?"潮流天后演唱会 · 乌鲁木齐站":"演唱会 "+i,city:"乌鲁木齐",venue:"测试场馆",date:"2026-09-27",status:"watched",recordState:"normal",category:"concert",artists:i===0?["歌手甲","歌手乙","歌手丙","歌手丁"]:["歌手甲"],lineup:[],companions:[],tags:[],setlist:[],media:[],favorite:false,colors:["#6671ab","#d2e2f2"],createdAt:date,updatedAt:date});
    tx.oncomplete=ok;tx.onerror=()=>fail(tx.error);
   });db.close();
  });
  await page.reload();
  const layout=toolbar.locator(".v3-archive-display-menu > summary");
  await layout.waitFor();
  assert.equal(await toolbar.getByText(/精选现场/).count(),0);
  assert.equal(await toolbar.locator(".v3-archive-display-bar").count(),0);
  const [menu,search]=await Promise.all([layout.boundingBox(),toolbar.locator(".archive-search-toggle").boundingBox()]);
  assert.ok(Math.abs(menu.y+menu.height/2-search.y-search.height/2)<6);
  await layout.click();
  const panel=toolbar.locator(".v3-archive-display-menu > .v3-collection-display-panel");
  const panelBox=await panel.boundingBox();
  assert.ok(panelBox.x>=0 && panelBox.x+panelBox.width<=width+1);
  const checks=await panel.locator(".v3-card-fields label").evaluateAll(labels=>labels.map(label=>{
    const check=label.querySelector("input").getBoundingClientRect(),caption=label.querySelector("span").getBoundingClientRect();
    return {gap:caption.left-check.right,spacing:getComputedStyle(label).justifyContent};
  }));
  assert.ok(checks.length>5&&checks.every(c=>c.gap>=5&&c.gap<=10),JSON.stringify({width,checks}));
  if(process.env.ARCHIVE_LAYOUT_PROOF)await panel.screenshot({path:process.env.ARCHIVE_LAYOUT_PROOF+"-"+width+".jpg",quality:82});
  await page.keyboard.press("Escape");
  assert.equal(await panel.isVisible(),false);
  await layout.click();
  await toolbar.locator(".archive-search-toggle").click();
  assert.equal(await panel.isVisible(),false);
  await page.keyboard.press("Escape");
  await layout.click();
  const columns=toolbar.getByLabel(width===390?"窄屏每行海报数量":"海报每行数量");
  await columns.selectOption(width===390?"2":"12");
  await page.waitForFunction(n=>getComputedStyle(document.querySelector(".v3-real-poster-grid")).gridTemplateColumns.split(/\s+/).length===n,width===390?2:12);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  if(width!==390){await page.reload();await layout.click();assert.equal(await columns.inputValue(),"12");await layout.click();}
  const nav=page.locator(".v3-view-library");
  if(await nav.isVisible())await nav.getByRole("button",{name:"巡演主题",exact:true}).click();
  else await page.getByLabel("更多档案视图").selectOption("巡演主题");
  const theme=page.getByRole("heading",{name:"潮流天后",exact:true});
  await theme.waitFor();
  assert.equal(await theme.count(),1);
  await page.getByLabel("巡演艺人").selectOption("歌手乙");
  assert.equal(await page.locator(".v3-tour-card").count(),1);
  console.log(width+": toolbar, columns, no featured row, shared bill and performer filter passed");
  await ctx.close();
 }
}finally{await browser.close();}
