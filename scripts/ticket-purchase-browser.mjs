import assert from "node:assert/strict";
import { chromium } from "playwright";

// Local Vite only. Both Damai reader endpoints return an offline fixture.
const target = new URL(process.env.TICKET_WATCH_BROWSER_URL || "http://127.0.0.1:5199/live-memory/?view=ticket-watch");
assert.ok(["localhost","127.0.0.1"].includes(target.hostname));
const listing = "https://detail.damai.cn/item.htm?id=123499999999";
const fixture = [
  "项目名称：合成演唱会", "开票时间：2038年3月21日 12:00",
  "演出时间：2038年5月1日、2日、3日、8日、9日、10日 19:30",
  "演出场馆：北京测试体育馆", "票档：380/680/980元",
].join("\n");
const browser = await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE});
const context = await browser.newContext({viewport:{width:Number(process.env.TICKET_WATCH_BROWSER_WIDTH||390),height:850}});
const page = await context.newPage();
const readArchive = ()=>page.evaluate(()=>new Promise((resolve,reject)=>{
  const open = indexedDB.open("echo-archive-v2:device-local",1);
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
    const db = open.result;
    const req = db.transaction("records","readonly").objectStore("records").getAll();
    req.onerror=()=>{db.close();reject(req.error);};
    req.onsuccess=()=>{db.close();resolve(req.result);};
  };
}));
page.setDefaultTimeout(8000);
page.on("pageerror",err=>console.error(err.message));
try {
  await context.route(/.*/,route=>{
    const url = new URL(route.request().url());
    if (url.origin===target.origin) return route.continue();
    if (url.origin==="https://r.jina.ai") return route.fulfill({status:200,body:fixture,headers:{"access-control-allow-origin":"*"}});
    return route.abort();
  });
  await page.goto(target.href);
  const parsed = await page.evaluate(async()=>{
    const { ticketChoices, detectTicketingPlatform } = await import("/live-memory/src/importers.ts");
    return {
      explicit:ticketChoices('{"performName":"2038-10-01 15:00","skuPrice":"380.50"},{"performName":"2038-10-01 20:00","skuPrice":"680"}'),
      sale:ticketChoices("开票时间：\n2038-10-01 10:00\n更新时间：2038-10-01 15:00\n手续费：20元"),
      invalid:ticketChoices("演出时间：2038-02-29 21:00"),
      hostile:detectTicketingPlatform("https://damai.cn.example.com/?itemId=455"),
    };
  });
  assert.deepEqual(parsed.explicit.sessions.map(s=>s.time),["15:00","20:00"]);
  assert.deepEqual(parsed.explicit.tiers,[380.5,680]);
  assert.deepEqual(parsed.sale,{sessions:[],tiers:[],saleTime:"2038-10-01T10:00"});
  assert.equal(parsed.invalid.sessions.length,0);
  assert.equal(parsed.hostile,"");
  const button = name=>page.getByRole("button",{name,exact:true});
  await button("使用本机档案").click();
  await button("新增待抢票").click();
  await page.getByLabel("演出名称").fill("未上架");
  await page.getByLabel("售票平台").selectOption("大麦");
  await page.getByLabel("代抢备注").fill("秘密备注");
  await button("保存").click();
  await button("编辑").click();
  await page.getByLabel("来源链接").fill(listing);
  await button("读取大麦链接").click();
  await button("应用到本条").click();
  assert.equal(await page.getByLabel("开票时间").inputValue(),"2038-03-21T12:00");
  await button("保存").click();
  await page.getByRole("heading",{name:"合成演唱会"}).waitFor();
  assert.equal(await page.locator(".ticket-watch-list article").count(),1);
  await button("已抢到").click();
  const purchase = page.getByLabel("购买平台");
  await purchase.waitFor();
  await button("取消").click();
  await purchase.waitFor({state:"detached"});
  assert.equal(await page.getByText("待抢记录已更新。").count(),0);
  assert.equal((await readArchive()).length,0);
  await page.goto(target.href);
  const concurrent = await context.newPage();
  concurrent.setDefaultTimeout(8000);
  await concurrent.goto(target.href);
  await concurrent.getByRole("button",{name:"已抢到",exact:true}).click();
  await concurrent.getByLabel("购买平台").waitFor();
  await button("已抢到").click();
  assert.equal(await purchase.inputValue(),"");
  assert.equal(await page.locator('[aria-label="演出场次"] button').count(),6);
  assert.equal(await page.locator('[aria-label="可选票档"] button').count(),3);
  assert.equal(await page.getByLabel("日期",{exact:true}).inputValue(),"2038-05-01");
  await button("2038-05-09 19:30").click();
  await button("¥680").click();
  for(const brand of ["damai","fenwandao","piaoxingqiu","maoyan","ctrip"]) {
    await purchase.selectOption(brand);
    await page.waitForFunction(()=>document.querySelector(".ticket-purchase img")?.naturalWidth>0);
  }
  assert.equal(await page.getByLabel("票价",{exact:true}).inputValue(),"680");
  await page.getByLabel("时间",{exact:true}).fill("20:15");
  await button("保存记录").click();
  await purchase.waitFor({state:"detached"});
  await concurrent.getByRole("button",{name:"保存记录",exact:true}).click();
  await concurrent.getByRole("alert").filter({hasText:"待抢记录已变更"}).waitFor();
  await concurrent.close();
  const records = await readArchive();
  const matching = records.filter(r=>r.title==="合成演唱会");
  assert.equal(matching.length,1);
  const [show]=matching;
  assert.equal(show.price,680);
  assert.equal(show.date,"2038-05-09");
  assert.equal(show.time,"20:15");
  assert.equal(show.sourceUrl,listing);
  assert.equal(show.sourceChannel,"ctrip");
  assert.ok(!JSON.stringify(show).includes("秘密备注"));
  // Batch import and editing a purchase share the same controls.
  await button("批量导入").click();
  const importer = page.locator(".import-drawer-v2");
  await importer.locator("textarea").fill(listing);
  await button("识别链接/文字").click();
  assert.equal(await purchase.inputValue(),"");
  await purchase.selectOption("maoyan");
  await button("2038-05-03 19:30").click();
  await button("¥980").click();
  await importer.getByLabel("本人票价").fill("921.50");
  await importer.getByLabel("演出名称").fill("批量导入夹具");
  await button("加入档案").click();
  await importer.locator(".import-draft-copy-v2").waitFor({state:"detached"});
  await button("关闭批量导入").click();
  const imported = await readArchive();
  const batch = imported.find(r=>r.title==="批量导入夹具");
  assert.equal(batch?.sourceChannel,"maoyan");
  assert.equal(batch?.price,921.5);
  assert.equal(batch?.date,"2038-05-03");
  await button("新增本机演出").click();
  await purchase.selectOption("piaoxingqiu");
  await page.getByPlaceholder("粘贴大麦、纷玩岛或票星球演出链接").fill(listing);
  await button("识别链接").click();
  await button("2038-05-10 19:30").waitFor();
  assert.equal(await purchase.inputValue(),"piaoxingqiu");
  await page.goto(target.href);
  await page.locator(".ticket-watch-card strong",{hasText:"已抢到"}).waitFor();
  await page.locator(".watch-purchase-summary",{hasText:"携程 · 2038-05-09 20:15 · ¥680"}).waitFor();
  assert.equal(await button("已抢到").count(),0);
  assert.equal(await button("导出日历提醒").count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  console.log("Ticket purchase: same-item preview, 6 dates, 3 prices, manual time, 5 logos, private notes, single archive passed.");
} catch (err) {
  console.error(page.url(),(await page.locator("body").innerText()).slice(-750));
  throw err;
} finally { await browser.close(); }
