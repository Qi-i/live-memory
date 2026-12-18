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
const posterUrl="https://img.alicdn.com/imgextra/i2/1111111111/watch-fixture.jpg";
const sourceUrl="https://detail.damai.cn/item.htm?id=1234567811111";
let posterOffline=false;
const browser = await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE});
const shell = async (width=390) => {
  const ctx = await browser.newContext({viewport:{width,height:850},serviceWorkers:"block"});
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
    if(u.href===posterUrl){
      if(posterOffline)return route.abort("internetdisconnected");
      return route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="180"><path fill="#234d41" d="M0 0h120v180H0z"/><circle fill="#d3aa6e" cx="75" cy="58" r="36"/><text fill="white" font-size="16" x="12" y="153">LIVE 2038</text></svg>'});
    }
    if(u.origin==="https://r.jina.ai"){
      assert.match(u.href,/damai\.cn.*1234567811111/);
      return route.fulfill({contentType:"text/plain",headers:{"access-control-allow-origin":"*"},body:JSON.stringify({itemName:"同账号合成演出",venueName:"档案测试厅",cityName:"上海",itemPic:posterUrl,showTime:"2038-06-04 19:30"})});
    }
    if(u.origin!==fixture)return route.abort();
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"POST,GET,OPTIONS","content-type":"application/json"};
    const respond=(value,status=200)=>route.fulfill({status,headers,body:JSON.stringify(value)});
    if(req.method()==="OPTIONS")return route.fulfill({status:204,headers});
    if(offline)return route.abort("internetdisconnected");
    const args=req.postDataJSON();
    assert.equal(args.p_expected_user,owner);
    assert.ok(!JSON.stringify(args).includes("不出本机"));
    assert.ok(!JSON.stringify(args).includes("posterUrl"));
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
  const a=await shell(390), b=await shell(1440);
  const named=(p,name)=>p.getByRole("button",{name,exact:true});
  await named(a.page,"新增待抢票").click();
  await a.page.getByLabel("演出名称").fill("同账号合成演出");
  await a.page.getByLabel("来源链接").fill(sourceUrl);
  await named(a.page,"读取大麦链接").click();
  await named(a.page,"应用到本条").click();
  await a.page.getByLabel("代抢备注").fill("不出本机");
  await named(a.page,"保存").click();
  await a.page.getByText("已保存到账号清单。",{exact:true}).waitFor();
  assert.equal(mutations,1);
  await named(b.page,"刷新账号清单").click();
  await b.page.getByRole("heading",{name:"同账号合成演出"}).waitFor();
  await a.page.locator(".ticket-watch-event img").waitFor();
  await a.page.waitForFunction(()=>document.querySelector(".ticket-watch-event img")?.naturalWidth>0);
  assert.equal(await a.page.locator(".ticket-watch-event img").getAttribute("referrerpolicy"),"no-referrer");
  await b.page.getByText("暂无海报",{exact:true}).waitFor();
  for(const pg of [a.page,b.page]){
    const layout=await pg.evaluate(()=>({documentWidth:document.documentElement.scrollWidth,w:innerWidth,top:document.querySelector(".ticket-watch-list").getBoundingClientRect().top,refresh:document.querySelector(".ticket-watch-refresh").getBoundingClientRect().width}));
    assert.ok(layout.documentWidth<=layout.w&&layout.top<230&&layout.refresh===34,JSON.stringify(layout));
  }
  if(process.env.WATCH_LAYOUT_PROOF){
    await a.page.screenshot({path:process.env.WATCH_LAYOUT_PROOF+"-390.png"});
    await b.page.screenshot({path:process.env.WATCH_LAYOUT_PROOF+"-1440.png"});
  }
  assert.equal(await b.page.getByText("代抢备注：不出本机").count(),0);
  offline=true;
  await named(a.page,"编辑").click();
  await a.page.getByLabel("城市",{exact:true}).fill("北京");
  await named(a.page,"保存").click();
  await a.page.getByText("改动已留在此浏览器，等待云端确认。").waitFor();
  assert.equal(mutations,1);
  await a.page.reload();
  await a.page.getByText("待云端确认",{exact:true}).waitFor();
  await a.page.locator(".ticket-watch-event img").waitFor();
  offline=false;
  await named(a.page,"重试待发改动").click();
  await a.page.getByText("已读取账号清单。",{exact:true}).waitFor();
  await named(b.page,"刷新账号清单").click();
  await b.page.locator(".ticket-watch-card p",{hasText:"北京"}).waitFor();
  assert.equal(mutations,2);
  assert.equal(server.size,1);
  // Simulate an older app writing only the v1 fields for the same source.
  const older=[...server.values()][0];server.set(older.id,{...older,revision:randomUUID(),payload:{...older.payload,city:"广州"}});
  await named(a.page,"刷新账号清单").click();
  await a.page.locator(".ticket-watch-card p",{hasText:"广州"}).waitFor();
  await a.page.locator(".ticket-watch-event img").waitFor();
  posterOffline=true;await a.page.reload();await a.page.getByText("海报暂不可用",{exact:true}).waitFor();posterOffline=false;
  server.set(older.id,{...older,revision:randomUUID(),payload:{...older.payload,sourceUrl:"https://detail.damai.cn/item.htm?id=1234567811112"}});
  await named(a.page,"刷新账号清单").click();await a.page.getByText("暂无海报",{exact:true}).waitFor();
  const oldLocal={...older.payload,id:randomUUID(),revision:randomUUID(),name:"旧清单测试",assistance:"不出本机",posterUrl};
  const legacyKey="live-memory-ticket-watch-v1:"+encodeURIComponent("account:"+owner)+":"+oldLocal.id;
  await a.page.evaluate(({legacyKey,oldLocal})=>localStorage.setItem(legacyKey,JSON.stringify(oldLocal)),{legacyKey,oldLocal});
  await a.page.getByText("清单设置",{exact:true}).click();
  await named(a.page,"预览本机旧清单").click();
  await a.page.getByRole("heading",{name:"本机旧清单预览"}).waitFor();
  assert.equal(mutations,2);
  await named(a.page,"导入这条").click();
  const legacyCard=a.page.locator(".ticket-watch-event").filter({has:a.page.getByRole("heading",{name:"旧清单测试",exact:true})});
  await legacyCard.locator("img").waitFor();
  assert.equal(mutations,3);
  assert.deepEqual(await a.page.evaluate(key=>JSON.parse(localStorage.getItem(key)),legacyKey),oldLocal);
  assert.equal(await named(a.page,"导入这条").isDisabled(),true);
  console.log("Account watch browser: signed-in 390/1440, compact controls, imported poster retention, v1 older app edit, unavailable image, source change, private notes, retry and consent-gated legacy import.");
} finally {await browser.close();}
