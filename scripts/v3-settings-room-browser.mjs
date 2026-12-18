import assert from "node:assert/strict";
import {chromium} from "playwright";
import {mkdir} from "node:fs/promises";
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
    await page.locator('summary[aria-label="更多工具"]').click();
    await page.getByRole("button",{name:/数据与设置|数据与备份/}).click();
    const settings=page.locator(".v3-settings-room");await settings.waitFor();
    await settings.getByText("个人资料",{exact:true}).waitFor();
    assert.equal(await settings.getByLabel("昵称",{exact:true}).count(),0);
    assert.equal(await settings.getByLabel("项目 URL",{exact:true}).count(),0);
    assert.equal(await settings.getByLabel("新密码",{exact:true}).count(),0);
    assert.ok(await settings.getByLabel("默认视图").isVisible());assert.ok(await settings.getByRole("group",{name:"外观模式"}).isVisible());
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

