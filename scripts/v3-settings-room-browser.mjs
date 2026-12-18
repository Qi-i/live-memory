import assert from "node:assert/strict";
import {chromium} from "playwright";
import {mkdir,readFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";

// Runs against a local build. The isolated browser never sends a request to a real cloud.
const target=new URL(process.env.V3_SETTINGS_URL||"http://127.0.0.1:4284/live-memory/");
assert.ok(["127.0.0.1","localhost"].includes(target.hostname));
const out=process.env.V3_SETTINGS_SHOTS||join(tmpdir(),"live-memory-settings-review");
await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE});
const user={id:"3446675d-e3fb-4c70-a08b-b5ebff65cc7c",aud:"authenticated",role:"authenticated",email:"fixture@example.invalid",user_metadata:{username:"fixture",nickname:"测试档案"},app_metadata:{provider:"email",providers:["email"]},identities:[],created_at:"2026-01-01T00:00:00Z"};
try{
 for(const width of [390,2048]){
  for(const mode of ["device","account"]){
    const context=await browser.newContext({viewport:{width,height:width===390?844:1050},serviceWorkers:"block"});
    await context.addInitScript(({mode,user})=>{
      if(mode==="device")localStorage.setItem("live-memory-device-only-v1","1");
      else localStorage.setItem("live-memory-account-session",JSON.stringify({access_token:"fixture-token",refresh_token:"fixture-refresh",expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:"bearer",user}));
    },{mode,user});
    await context.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.origin===target.origin)return route.continue();
      if(url.hostname!=="fixture.invalid")return route.abort();
      const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"POST,GET,OPTIONS","content-type":"application/json"};
      if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
      return route.fulfill({status:200,headers,body:JSON.stringify(url.pathname==="/auth/v1/user"?user:url.pathname.endsWith("/live_memory_v3_mode_account")?"v3":[])});
    });
    const page=await context.newPage();page.setDefaultTimeout(7500);
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    await page.goto(target.href);
    const top=page.locator(".v3-real-topbar");
    const refresh=top.getByRole("button",{name:"刷新档案",exact:true});
    await refresh.waitFor({state:"visible"});
    assert.equal(await top.getByText("账号档案",{exact:true}).count(),0);
    assert.equal(await top.getByRole("button",{name:"切换浅色或深色主题"}).count(),0);
    assert.equal(await page.getByRole("button",{name:"添加演出",exact:true}).count(),0);
    if(mode==="device"){
      await page.evaluate(async()=>{
        const db=await new Promise((resolve,reject)=>{const req=indexedDB.open("echo-archive-v2:device-local",1);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
        await new Promise((resolve,reject)=>{
          const tx=db.transaction("records","readwrite");
          tx.objectStore("records").put({schemaVersion:2,id:"settings-export-fixture",title:"刷新验证合成演出",city:"北京",venue:"测试场馆",
            date:"2028-05-10",time:"19:30",status:"planned",recordState:"normal",category:"concert",artists:["测试艺人"],lineup:[],companions:[],tags:[],setlist:[],
            media:[],sourceChannel:"",favorite:false,colors:["#6671ab","#d2e2f2"],createdAt:"2026-11-15T00:00:00.000Z",updatedAt:"2026-11-15T00:00:00.000Z"});
          tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
        });
        db.close();
      });
      assert.equal(await page.getByText("刷新验证合成演出",{exact:true}).count(),0);
      await refresh.click();
      await page.getByText("刷新验证合成演出",{exact:true}).waitFor();
    }else{
      const inbox=top.locator(".v3-inbox-trigger");await inbox.waitFor({state:"visible"});
      await inbox.click();await page.getByRole("dialog",{name:"档案同步"}).waitFor();
      await page.getByRole("button",{name:"关闭同步明细"}).click();
    }
    const more=top.getByLabel("更多工具");await more.click();
    const menu=top.locator(".v3-real-more-menu");await menu.waitFor();
    assert.equal(await menu.getByRole("link").count(),0);
    assert.equal(await menu.getByRole("button",{name:/刷新|同步|导出|地图设置/}).count(),0);
    assert.equal(await menu.getByRole("button").count(),width===390?3:1);
    const box=await menu.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+1);
    await page.screenshot({path:join(out,mode+"-"+width+"-menu.png")});
    await menu.getByRole("button",{name:"数据与设置",exact:true}).focus();
    await page.keyboard.press("Escape");
    await menu.waitFor({state:"hidden"});
    assert.ok(await more.evaluate(el=>document.activeElement===el));
    await more.click();
    await menu.getByRole("button",{name:"数据与设置",exact:true}).click();
    const settings=page.locator(".v3-settings-room");await settings.waitFor();
    await page.waitForFunction(()=>document.activeElement?.matches(".settings-room-title h1"));
    const backup=settings.getByRole("button",{name:"导出完整备份",exact:true});
    const reminder=settings.getByRole("button",{name:"导出安卓提醒",exact:true});
    const map=settings.getByRole("button",{name:"地图设置",exact:true});
    for(const control of [backup,reminder,map,settings.getByRole("link",{name:"Qi-Ledger"}),settings.getByRole("link",{name:"QiHub 工作台"})])assert.equal(await control.count(),1);
    await map.click();await page.getByRole("dialog",{name:"地图设置"}).waitFor();
    await page.getByRole("button",{name:"关闭地图设置"}).click();
    if(mode==="device"){
      for(const [control,prefix] of [[backup,"live-memory-local-"],[reminder,"live-memory-concert-reminders-"]]){
        const response=page.waitForEvent("download");
        await control.click();const file=await response;
        assert.ok(file.suggestedFilename().startsWith(prefix),file.suggestedFilename());
        const json=JSON.parse(await readFile(await file.path(),"utf8"));
        assert.equal(json.records[0].id,"settings-export-fixture");
      }
    }else{
      const auto=settings.getByRole("button",{name:/^(开启|关闭)联网自动同步$/});
      await auto.waitFor();assert.equal(await auto.count(),1);
    }
    await settings.getByText("个人资料",{exact:true}).waitFor();
    assert.equal(await settings.getByLabel("昵称",{exact:true}).count(),0);
    assert.equal(await settings.getByLabel("项目 URL",{exact:true}).count(),0);
    assert.equal(await settings.getByLabel("新密码",{exact:true}).count(),0);
    assert.ok(await settings.getByLabel("默认视图").isVisible());assert.ok(await settings.getByRole("group",{name:"外观模式"}).isVisible());
    if(mode==="device"){
      const appearance=settings.getByRole("group",{name:"外观模式"});
      await appearance.getByRole("button",{name:"深色",exact:true}).click();
      await page.waitForFunction(()=>document.documentElement.dataset.appearance==="dark");
      await appearance.getByRole("button",{name:"浅色",exact:true}).click();
      await page.waitForFunction(()=>document.documentElement.dataset.appearance==="light");
    }
    await settings.getByLabel("选择原图完整备份").waitFor({state:"attached"});
    const rect=await settings.evaluate(el=>({width:el.clientWidth,overflow:el.scrollWidth-el.clientWidth,left:el.getBoundingClientRect().left,sections:[...el.querySelectorAll(".settings-chapter")].map(s=>Math.round(s.getBoundingClientRect().height))}));
    assert.ok(rect.width>0&&rect.overflow<=1,JSON.stringify(rect));
    assert.ok(rect.sections.every(h=>h>0&&h<740),JSON.stringify(rect));
    await page.screenshot({path:join(out,mode+"-"+width+".png"),fullPage:true});
    await settings.getByText("个人资料",{exact:true}).scrollIntoViewIfNeeded();
    if(width===390)await page.screenshot({path:join(out,mode+"-390-account-tools.png")});
    await settings.getByText("个人资料",{exact:true}).click();
    await settings.getByLabel("昵称",{exact:true}).waitFor({state:"visible"});
    await settings.getByText("个人资料",{exact:true}).click();
    if(mode==="account"){
      await settings.getByText("账号安全",{exact:true}).click();
      await settings.getByLabel("新密码",{exact:true}).fill("fixture-only");
      await settings.getByText("账号安全",{exact:true}).click();
      await settings.getByText("账号安全",{exact:true}).click();
      assert.equal(await settings.getByLabel("新密码",{exact:true}).inputValue(),"");
      await settings.getByText("个人云端",{exact:true}).click();
      await settings.getByLabel("项目 URL",{exact:true}).waitFor({state:"visible"});
      assert.equal(await settings.getByLabel("公开连接密钥",{exact:true}).getAttribute("type"),"password");
    }
    assert.deepEqual(errors,[]);console.log(mode,width,JSON.stringify(rect));
    await context.close();
  }
 }
 console.log("Settings browser passed. Screenshots: "+out);
}finally{await browser.close()}
