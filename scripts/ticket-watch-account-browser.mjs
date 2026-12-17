import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

// Vite test only: set VITE_TICKET_WATCH_ACCOUNT_V1=1, VITE_ACCOUNT_SUPABASE_URL
// to https://fixture.invalid and VITE_ACCOUNT_SUPABASE_ANON_KEY to fixture-key.
const target = new URL(process.env.TICKET_WATCH_BROWSER_URL || "http://127.0.0.1:5297/live-memory/?view=ticket-watch");
assert.ok(["localhost","127.0.0.1"].includes(target.hostname));
const fixture = "https://fixture.invalid";
const owner = randomUUID();
const server = new Map();
let offline = false;
let mutations = 0;
const browser = await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE});
const shell = async () => {
  const ctx = await browser.newContext({viewport:{width:390,height:850},serviceWorkers:"block"});
  await ctx.addInitScript(({owner})=>{
    localStorage.setItem("live-memory-account-session",JSON.stringify({
      access_token:"fixture-token",refresh_token:"fixture-refresh",
      expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:"bearer",
      user:{id:owner,aud:"authenticated",role:"authenticated",email:"fixture@example.invalid",
        app_metadata:{provider:"email"},user_metadata:{username:"fixture"},created_at:"2026-12-17T00:00:00Z"},
    }));
  },{owner});
  await ctx.route(/.*/,async route=>{
    const req=route.request();
    const u=new URL(req.url());
    if(u.origin===target.origin)return route.continue();
    if(u.origin!==fixture)return route.abort();
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"POST,GET,OPTIONS","content-type":"application/json"};
    const respond=(value,status=200)=>route.fulfill({status,headers,body:JSON.stringify(value)});
    if(req.method()==="OPTIONS")return route.fulfill({status:204,headers});
    if(offline)return route.abort("internetdisconnected");
    const args=req.postDataJSON();
    assert.equal(args.p_expected_user,owner);
    assert.ok(!JSON.stringify(args).includes("不出本机"));
    if(u.pathname.endsWith("/live_memory_ticket_watch_list_v1"))return respond([...server.values()].sort((a,b)=>a.id.localeCompare(b.id)));
    assert.ok(u.pathname.endsWith("/live_memory_ticket_watch_cas_v1"));
    const prior=server.get(args.p_id);
    if(prior?.revision===args.p_revision)return respond([prior]);
    if((prior?.revision||null)!==args.p_expected_revision) return respond({code:"P0001",message:"TICKET_WATCH_REVISION_CONFLICT"},400);
    mutations++;
    const next={id:args.p_id,revision:args.p_revision,payload:args.p_payload};
    server.set(next.id,next);
    return respond([next]);
  });
  const page=await ctx.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(target.href);
  await page.getByText("已读取账号清单，可离线编辑。",{exact:true}).waitFor();
  return {ctx,page};
};

try {
  const a=await shell(), b=await shell();
  const named=(p,name)=>p.getByRole("button",{name,exact:true});
  await named(a.page,"新增待抢票").click();
  await a.page.getByLabel("演出名称").fill("同账号合成演出");
  await a.page.getByLabel("代抢备注").fill("不出本机");
  await named(a.page,"保存").click();
  await a.page.getByText("已保存到账号清单。",{exact:true}).waitFor();
  assert.equal(mutations,1);
  await named(b.page,"刷新账号清单").click();
  await b.page.getByRole("heading",{name:"同账号合成演出"}).waitFor();
  assert.equal(await b.page.getByText("代抢备注：不出本机").count(),0);
  offline=true;
  await named(a.page,"编辑").click();
  await a.page.getByLabel("城市",{exact:true}).fill("北京");
  await named(a.page,"保存").click();
  await a.page.getByText("改动已留在此浏览器，等待云端确认。").waitFor();
  assert.equal(mutations,1);
  await a.page.reload();
  await a.page.getByText("待云端确认",{exact:true}).waitFor();
  offline=false;
  await named(a.page,"重试待发改动").click();
  await a.page.getByText("已读取账号清单。",{exact:true}).waitFor();
  await named(b.page,"刷新账号清单").click();
  await b.page.locator(".ticket-watch-card p",{hasText:"北京"}).waitFor();
  assert.equal(mutations,2);
  assert.equal(server.size,1);
  console.log("Account watch browser: same account across contexts, note privacy, offline reload, exact retry and confirmed current listing.");
} finally {await browser.close();}
