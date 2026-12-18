import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const url=new URL(process.env.V3_REAL_AUDIT_URL || "http://127.0.0.1:4277/live-memory/?v3-real-workspace=1");
assert(["localhost","127.0.0.1"].includes(url.hostname),"Local, synthetic data only");
const output="output/insight-filters";
await mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true,...process.env.V3_BROWSER_EXECUTABLE&&{executablePath:process.env.V3_BROWSER_EXECUTABLE}});
const events=[
  ["festival-bj","北京","2001-03-15","festival","watched",["甲"],["乙"],180],
  ["concert-bj","北京","2001-05-08","concert","planned",["丙"],[],0], // elapsed planned is watched; free is a known price
  ["theatre-tj","天津","2002-03-03","theatre","watched",["丙"],[],null],
  ["concert-future","北京","2099-06-03","concert","planned",["丙"],[],999],
  ["wish-sh","上海","2099-08-03","concert","wish",["甲"],[],800],
  ["cancel-future","北京","2099-04-06","concert","planned",["甲"],[],300,"cancelled"],
  ["refund-future","上海","2099-04-07","concert","planned",["丁"],[],400,"refunded"],
];
try {
  for(const width of [2048,1440,390]){
    const ctx=await browser.newContext({viewport:{width,height:width>500?1085:844},serviceWorkers:"block",
      ...(width===390&&{isMobile:true,hasTouch:true,reducedMotion:"reduce"})});
    const errors=[],requests=[];
    await ctx.route("**/*",r=>{if(new URL(r.request().url()).origin===url.origin)return r.continue();requests.push(r.request().url());return r.abort();});
    await ctx.addInitScript(()=>{
      localStorage.setItem("live-memory-device-only-v1","1");
      localStorage.setItem("echoArchiveSettingsV2:device-local",JSON.stringify({map:sessionStorage.fixtureOffline ? {provider:"sample"} : {provider:"amap",amapKey:"offline-fixture"}}));
      globalThis.__amapMaps=0;
      globalThis.AMap={
        Map:class{constructor(host){if(sessionStorage.fixtureMapError)throw new Error("fixture SDK unavailable");this.host=host;globalThis.__amapMaps++;}
          add(markers){markers.forEach(({content},i)=>{
            Object.assign(content.style,{position:"absolute",left:(27+i*12)+"%",top:"53%"});
            this.host.append(content);
          });}destroy(){this.host.replaceChildren();}on(){} setZoomAndCenter(){}},
        Marker:class{constructor({content}){this.content=content;}on(e,fn){this.content.addEventListener(e,fn);}},
      };
    });
    const page=await ctx.newPage();page.setDefaultTimeout(10000);page.setDefaultNavigationTimeout(30000);page.on("pageerror",e=>errors.push(e.message));
    await page.goto(url.href,{waitUntil:"domcontentloaded"});await page.locator("[data-ui-system=v3]").waitFor();
    await page.evaluate(async rows=>{
      const poster=document.createElement("canvas");poster.width=120;poster.height=180;
      const graphics=poster.getContext("2d");graphics.fillStyle="#0f483c";graphics.fillRect(0,0,120,180);
      const coverSource=poster.toDataURL("image/png");
      await new Promise((ok,no)=>{
        const req=indexedDB.open("echo-archive-v2:device-local",1);
        req.onupgradeneeded=()=>{const s=req.result.createObjectStore("records",{keyPath:"id"});for(const k of ["date","city","status","category"])s.createIndex(k,k);};
        req.onerror=()=>no(req.error);req.onsuccess=()=>{
          const db=req.result,tx=db.transaction("records","readwrite"),s=tx.objectStore("records");
          for(const [id,city,date,category,status,artists,guests,price,recordState] of rows)s.put({schemaVersion:2,id,title:id,
            city,venue:city+"场馆",date,category,status,artists,lineup:[...artists,...guests].map(name=>({name,role:"artist"})),price,
            companions:[],tags:[],setlist:[],media:id==="festival-bj"?[{id:"festival-poster",recordId:id,
              kind:"poster",src:coverSource,
              source:"local",createdAt:"2001-01-01T00:00:00.000Z",updatedAt:"2001-01-01T00:00:00.000Z"}]:[],
            recordState:recordState||"normal",favorite:false,sourceChannel:"",colors:["#aaa","#ddd"],
            createdAt:"2001-01-01T00:00:00.000Z",updatedAt:"2001-01-01T00:00:00.000Z"});
          tx.oncomplete=()=>{db.close();ok();};tx.onerror=()=>no(tx.error);
        };
      });
    },events);
    await page.reload();await page.getByText("festival-bj",{exact:true}).first().waitFor();
    const nav=v=>page.getByRole("button",{name:v,exact:true}).first().click();
    const header=page.locator("[data-insight-header]"),toggle=()=>header.getByRole("button",{name:/^筛选/}).click();
    const select=(label,val)=>header.getByRole("combobox",{name:label,exact:true}).selectOption(val);
    const summary=()=>header.locator("small").textContent();
    const reset=()=>header.getByRole("button",{name:"清除筛选"}).click();
    const assertNoOverflow=async()=>{
      assert((await page.locator(".v3-workspace-content").evaluate(el=>el.scrollWidth-el.clientWidth))<=1);
      assert((await header.evaluate(el=>el.scrollWidth-el.clientWidth))<=1);
    };
    await nav("统计");await header.waitFor();assert.equal(await summary(),"7 场演出");
    assert.match(await page.locator("[data-price-coverage]").textContent(),/2\/3 场已看有票价 · 中位数 ¥90/);
    await page.screenshot({path:output+"/stats-all-"+width+".png"});await toggle();
    await select("观演统计年份","2001");assert.equal(await summary(),"2 场演出");
    await select("观演统计状态","watched");await select("观演统计类型","festival");await select("观演统计艺人","乙");
    assert.equal(await summary(),"1 场演出");
    assert.deepEqual(await page.locator(".v3-real-metrics article>strong").allTextContents(),["1","1","1","¥180"]);
    const rows=h=>page.getByRole("heading",{name:h,exact:true}).locator("..").locator(".v3-real-bar-row");
    assert.deepEqual(await rows("年度分布").allTextContents(),["20011 / 1"]);assert.deepEqual(await rows("城市分布").allTextContents(),["北京1"]);
    assert.deepEqual(await rows("观演状态").allTextContents(),["已看1100%"]);
    assert.deepEqual(await rows("演出类型").allTextContents(),["音乐节1100%"]);
    assert.ok((await rows("常看艺人").allTextContents()).includes("乙1"),"Lineup-only guest retained in ranking");
    assert.equal(await page.locator(".v3-stats-months>div b").nth(2).textContent(),"1");
    assert.deepEqual(await page.locator(".v3-real-topbar-stats b").allTextContents(),["1档案","1已看","1城市"]);
    await assertNoOverflow();await page.screenshot({path:output+"/stats-"+width+".png"});
    await select("观演统计城市","天津");await page.getByText("没有符合这些条件的演出").waitFor();
    await reset();assert.equal(await summary(),"7 场演出");
    await select("观演统计年份","2099");
    await select("观演统计状态","cancelled");await select("观演统计城市","北京");
    assert.equal(await summary(),"1 场演出");
    assert.deepEqual(await rows("观演状态").allTextContents(),["已取消1100%"]);
    assert.deepEqual(await page.locator(".v3-real-metrics article>strong").allTextContents(),["1","0","1","—"]);
    await select("观演统计状态","refunded");await page.getByText("没有符合这些条件的演出").waitFor();
    await select("观演统计城市","上海");assert.equal(await summary(),"1 场演出");
    assert.deepEqual(await rows("观演状态").allTextContents(),["已退款1100%"]);
    await reset();
    await select("观演统计状态","planned");assert.equal(await summary(),"1 场演出","Future cancellations/refunds are not upcoming");
    assert.equal(await page.locator(".v3-real-metrics article>strong").last().textContent(),"—");
    await nav("城市");assert.equal(await summary(),"3 座城市 · 7 场演出");await toggle();
    await select("城市与场馆城市","北京");await select("城市与场馆年份","2001");await select("城市与场馆类型","festival");
    await select("城市与场馆艺人","乙");await select("城市与场馆状态","watched");
    assert.equal(await summary(),"1 座城市 · 1 场演出");
    const rank=page.locator(".venue-ranking"),markers=page.locator(".amap-map-host .amap-poster-marker");
    await markers.first().waitFor();assert.equal(await markers.count(),1);assert.equal(await rank.locator(".venue-ranking-list>button").count(),1);
    const modeButtons=page.getByRole("group",{name:"地图标记样式"});
    await modeButtons.getByRole("button",{name:"场次",exact:true}).waitFor();
    const mapBuilds=await page.evaluate(()=>globalThis.__amapMaps);
    assert.equal(await page.getByRole("button",{name:"高德地图设置",exact:true}).count(),0);
    assert.equal(await markers.first().locator("img").count(),0,"Count mode does not mount or fetch a poster");
    await modeButtons.getByRole("button",{name:"海报",exact:true}).click();
    await markers.first().locator(".amap-workspace-marker-cover img").waitFor();
    assert.equal(await page.evaluate(()=>globalThis.__amapMaps),mapBuilds,"Mode switch does not recreate AMap");
    if(width>500)await markers.first().hover();else await markers.first().focus();
    assert.match(await page.locator("[data-marker-preview]").textContent(),/北京1 场2001-03-15 · festival-bj/);
    await page.locator(".amap-map-shell").screenshot({path:output+"/cities-marker-mode-"+width+".png"});
    if(width<=500){
      assert(await markers.first().evaluate(el=>getComputedStyle(el).transform==="none"&&parseFloat(getComputedStyle(el).transitionDuration)<0.0001),
        "Reduced motion disables movement and leaves at most the browser's animation shim");
      await markers.first().tap();
    }else await markers.first().press("Enter");
    await rank.locator(".venue-selected-records").waitFor();
    assert.deepEqual(await rank.locator(".venue-selected-records strong").allTextContents(),["festival-bj"]);
    await rank.getByRole("button",{name:"场馆",exact:true}).click();assert.equal(await rank.locator(".venue-ranking-list>button").count(),1);
    await page.locator("[data-unlocated-places]").waitFor();assert.equal(await markers.count(),0,"Unlocated venue is not plotted at an invented point");
    await assertNoOverflow();await page.screenshot({path:output+"/cities-"+width+".png"});
    if(width<=500)await page.locator('summary[aria-label="更多工具"]').click();
    const makeShare=page.getByRole("button",{name:"制作分享图",exact:true});
    assert.equal(await makeShare.count(),1,"Exactly one visible city share entry");
    assert.equal(await page.getByRole("button",{name:"批量导入",exact:true}).count(),0,"Archive-only import does not crowd the city workspace");
    await makeShare.click();
    const dlg=page.getByRole("dialog",{name:"分享工作室"});
    await dlg.waitFor();assert.match(await dlg.locator(".share-preview-area").textContent(),/1 场演出/);
    assert.ok(!(await dlg.textContent()).includes("theatre-tj"));
    await dlg.getByRole("button",{name:"退出分享制作"}).first().click();
    await header.waitFor();
    assert.equal(await summary(),"1 座城市 · 1 场演出");
    if(await header.getByRole("button",{name:/^筛选/}).getAttribute("aria-expanded")==="false")await toggle();
    await toggle();assert.ok((await header.locator(".v3-insight-chosen").textContent()).includes("乙"),"Conditions visible when collapsed");
    await nav("统计");assert.equal(await summary(),"1 场演出","Per-page filters independent and restored");
    await nav("城市");await toggle();await select("城市与场馆城市","上海");await page.getByText("没有符合这些条件的演出").waitFor();
    assert.equal(await markers.count(),0);await reset();assert.equal(await summary(),"3 座城市 · 7 场演出");
    await markers.nth(2).waitFor();assert.equal(await rank.locator(".venue-ranking-list>button").count(),3);
    await select("城市与场馆年份","2099");await select("城市与场馆类型","concert");
    await select("城市与场馆状态","planned");assert.equal(await summary(),"1 座城市 · 1 场演出");
    await markers.filter({has:page.locator("span.amap-workspace-marker-count",{hasText:"1"})}).first().waitFor();
    assert.deepEqual(await rank.locator(".venue-ranking-list>button>span").allTextContents(),["北京2099-06-03"]);
    await select("城市与场馆状态","refunded");assert.equal(await summary(),"1 座城市 · 1 场演出");
    await markers.filter({has:page.locator("span.amap-workspace-marker-count",{hasText:"1"})}).first().waitFor();
    assert.deepEqual(await rank.locator(".venue-ranking-list>button>span").allTextContents(),["上海2099-04-07"]);
    await rank.locator(".venue-ranking-list>button").first().click();
    assert.deepEqual(await rank.locator(".venue-selected-records strong").allTextContents(),["refund-future"]);
    await page.evaluate(()=>sessionStorage.fixtureOffline="1");await page.reload();await page.locator("[data-ui-system=v3]").waitFor();
    await nav("城市");const offline=page.locator(".venue-offline-summary");await offline.waitFor();
    const geometry=await offline.evaluate(el=>{
      const heading=el.querySelector(".venue-map-heading").getBoundingClientRect();
      return Array.from(el.querySelectorAll(".venue-offline-grid button")).slice(0,2).every(b=>b.getBoundingClientRect().top>=heading.bottom);
    });
    assert.equal(geometry,true,"Offline title overlaps neither first nor second place");
    assert.equal(await offline.getByRole("button",{name:"高德地图设置",exact:true}).count(),1);
    if(width===390){
      await page.evaluate(()=>{delete sessionStorage.fixtureOffline;sessionStorage.fixtureMapError="1";});
      await page.reload();await page.locator("[data-ui-system=v3]").waitFor();await nav("城市");
      await page.locator(".amap-map-host[data-amap-status=error]").waitFor();
      await page.locator("[data-amap-error-action]").click();
      await page.getByRole("dialog",{name:"地图设置",exact:true}).waitFor();
    }
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);console.log(width+": stats distributions and price coverage, map markers/modes, hover and activation, no invented coordinates, offline overlap and shared filters PASS");
    await ctx.close();
  }
} finally {await browser.close();}
