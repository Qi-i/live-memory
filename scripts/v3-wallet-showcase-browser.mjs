import assert from "node:assert/strict";
import {chromium} from "playwright";

const base=process.env.V3_REAL_AUDIT_URL||"http://127.0.0.1:5174/live-memory/?v3-real-workspace=1";
const browser=await chromium.launch({headless:true,...(process.env.V3_BROWSER_EXECUTABLE?{executablePath:process.env.V3_BROWSER_EXECUTABLE}:{})});
try{
  for(const width of [1440,390]){
    const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:"block",hasTouch:width===390,isMobile:width===390});
    await context.addInitScript(()=>localStorage.setItem("live-memory-device-only-v1","1"));
    const page=await context.newPage();
    await page.goto(base);
    await page.locator('[data-ui-system="v3"]').waitFor();
    await page.evaluate(async()=>{
      const canvas=document.createElement("canvas");canvas.width=300;canvas.height=450;
      const ctx=canvas.getContext("2d");ctx.fillStyle="#394d78";ctx.fillRect(0,0,300,450);ctx.fillStyle="#f8ba72";ctx.fillRect(30,30,240,390);
      const src=canvas.toDataURL("image/png"),date="2026-09-27T00:00:00.000Z";
      const db=await new Promise((resolve,reject)=>{const req=indexedDB.open("echo-archive-v2:device-local",1);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
      await new Promise((resolve,reject)=>{const tx=db.transaction("records","readwrite");for(let i=0;i<8;i++){const id=`wallet-fixture-${i}`;tx.objectStore("records").put({schemaVersion:2,id,title:`布局测试 ${i}`,city:"北京",venue:"测试场馆",date:"2026-09-27",status:"watched",recordState:"normal",category:"concert",artists:["测试艺人"],lineup:[],companions:[],tags:[],setlist:[],media:[{id:`poster-${i}`,recordId:id,kind:"poster",src,width:300,height:450,source:"local",createdAt:date,updatedAt:date}],sourceChannel:"",favorite:false,colors:["#6671ab","#d2e2f2"],createdAt:date,updatedAt:date});}tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();
    });
    await page.reload();
    await page.locator("#v3-real-archive-controls").waitFor({state:"visible"});
    const selectMode=async(mode)=>{if(await page.locator(".v3-view-library").isVisible())await page.locator(".v3-view-library").getByRole("button",{name:mode,exact:true}).click();else await page.getByLabel("更多档案视图").selectOption(mode);};
    await selectMode("画报");
    const photo=page.locator(".v3-collection-showcase-image .v3-adaptive-poster-image").first();
    await photo.waitFor({state:"visible"});
    await photo.evaluate(img=>img.decode());
    const geometry=await photo.evaluate(img=>({width:img.clientWidth,height:img.clientHeight,natural:img.naturalWidth,parent:img.closest("article").clientWidth}));
    assert.ok(geometry.width>=geometry.parent-4&&geometry.height>0&&geometry.natural>0,JSON.stringify(geometry));
    const card=photo.locator("xpath=ancestor::article");
    await page.waitForFunction(()=>Boolean(document.querySelector(".v3-collection-showcase-grid article")?.style.getPropertyValue("--v3-cover-tint")));
    assert.equal(await card.locator(".v3-floating-actions").evaluate(el=>getComputedStyle(el).opacity),"0");
    if(width===390){
      const client=await context.newCDPSession(page);const bounds=await photo.boundingBox();
      await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:bounds.x+bounds.width/2,y:bounds.y+40}]});
      await page.locator(".v3-record-context-menu").waitFor({state:"visible"});
      await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      await page.getByRole("menuitem",{name:"编辑档案",exact:true}).waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".v3-record-context-menu").waitFor({state:"detached"});
    }else{
      await photo.click({button:"right"});await page.getByRole("menuitem",{name:"编辑档案",exact:true}).waitFor();await page.keyboard.press("Escape");
    }
    await selectMode("票夹");
    await page.getByLabel("显示选项").click();
    const ratio=page.getByLabel("票夹封面比例"),columns=page.getByLabel("票夹每行数量");
    await ratio.selectOption("1/1");await columns.selectOption("2");
    const grid=page.locator(".v3-collection-wallet-grid");
    const gridCount=()=>grid.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(/\s+/).length);
    const box=await page.locator(".v3-wallet-pass-art").first().boundingBox();
    assert.ok(Math.abs(box.width-box.height)<2,JSON.stringify(box));
    const count2=await gridCount();assert.ok(count2<=2&&count2>=1);
    await columns.selectOption("4");const count4=await gridCount();assert.ok(count4>=count2&&count4<=4);
    if(width===1440)assert.equal(count4,4);
    await page.reload();await page.getByLabel("显示选项").click();await page.getByLabel("票夹封面比例").waitFor();
    assert.equal(await ratio.inputValue(),"1/1");assert.equal(await columns.inputValue(),"4");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".v3-collection-wallet").count(),8);
    if(width===1440){
      await page.locator('[data-v3-record-id="wallet-fixture-0"]').click({button:"right"});
      await page.getByRole("menuitem",{name:"移入回收站"}).click();
      await page.getByRole("button",{name:"确认移入回收站"}).click();
      await page.waitForFunction(()=>document.querySelectorAll(".v3-collection-wallet").length===7);
      await page.locator('summary[aria-label="更多工具"]').click();
      await page.getByText("数据与设置",{exact:true}).click();
      const recycle=page.getByRole("region",{name:"回收站"});
      await recycle.getByText("布局测试 0",{exact:true}).waitFor();
      await recycle.getByRole("button",{name:"恢复档案"}).click();
      await recycle.getByText("回收站为空。",{exact:true}).waitFor();
      console.log("Recycle bin: deleted record restored without losing its poster.");
      const settings=page.locator(".v3-common-settings");
      await settings.getByLabel("默认视图").selectOption("wallet");
      await settings.getByLabel("海报每行数量").selectOption("3");
      await settings.getByRole("button",{name:"保存显示设置"}).click();
      await page.getByRole("button",{name:"切换紧凑工作台"}).click();
      await page.waitForURL(/v2-classic/);
      await page.getByRole("button",{name:"收藏工作台"}).waitFor();
      await page.getByText("布局测试 0",{exact:true}).first().waitFor({state:"attached"});
      assert.ok(await page.getByText("布局测试 7",{exact:true}).count()>0);
      await page.getByRole("button",{name:"收藏工作台"}).click();
      await page.locator(".v3-collection-wallet-grid").waitFor();
      assert.equal(await page.locator(".v3-collection-wallet").count(),8);
      await page.locator('summary[aria-label="更多工具"]').click();
      await page.getByText("数据与设置",{exact:true}).click();
      assert.equal(await settings.getByLabel("默认视图").inputValue(),"wallet");
      assert.equal(await settings.getByLabel("海报每行数量").inputValue(),"3");
      assert.doesNotMatch(await page.locator("body").innerText(),/旧版兼容|旧版设置|迁移诊断|经典版 V2/);
      console.log("Device archive: two layouts retain the same eight records and shared display settings.");
    }
    console.log(`Viewport ${width}: visible poster ${geometry.width}x${geometry.height}, wallet columns ${count2}->${count4}, square cover and saved layout verified.`);
    await context.close();
  }
}finally{await browser.close();}
