// Page-level regression: real archive entry point, isolated synthetic device scope.
import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
import path from "node:path";
import {chromium} from "playwright";
import {createServer} from "vite";
// Test the production shell, including when no preconfigured server is running.
process.env.VITE_V3_PRODUCTION="1";
const server=process.env.ARCHIVE_TEST_ORIGIN?null:await createServer({configLoader:"runner",server:{host:"127.0.0.1",port:0}});
if(server)await server.listen();
const origin=process.env.ARCHIVE_TEST_ORIGIN||"http://127.0.0.1:"+server.httpServer.address().port;
const snapshot=process.env.ARCHIVE_CATALOG_SHOTS;
const browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE});
if(snapshot)await mkdir(snapshot,{recursive:true});
try {
 for(const width of [2048,1280,768,390]){
  const ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:"block"});
  await ctx.addInitScript(()=>localStorage.setItem("live-memory-device-only-v1","1"));
  await ctx.route("**/*",r=>["localhost","127.0.0.1"].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const page=await ctx.newPage();
  await page.goto(origin+"/live-memory/?v3-real-workspace=1");
  await page.locator("#v3-real-archive-controls").waitFor();
  await page.evaluate(async()=>{
   const db=await new Promise((ok,fail)=>{const q=indexedDB.open("echo-archive-v2:device-local",1);q.onsuccess=()=>ok(q.result);q.onerror=()=>fail(q.error);});
   await new Promise((ok,fail)=>{
    const tx=db.transaction("records","readwrite"),artists=["林音","闻山","陈晨","余石","徐杉","方安","肖舟","万方","叶渝"];
    const cityNames=["成都","重庆","武汉","长沙","广州","长春","南京","苏州","南昌"];
    const poster=document.createElement("canvas");poster.width=90;poster.height=125;const g=poster.getContext("2d");
    for(let i=0;i<26;i++){const id="catalog-"+i,stamp="2026-09-22T12:00:00Z",artist=artists[i<13?0:1+i%8],city=i<12?"北京":cityNames[i%9];
     g.fillStyle=["#285e69","#983e45","#926638","#485171"][i%4];g.fillRect(0,0,90,125);
     g.fillStyle="#ffedcb";g.font="19px Georgia";g.fillText("LIVE",9,77);g.fillText(String(i+1).padStart(2,"0"),9,103);
     tx.objectStore("records").put({schemaVersion:2,id,title:artist+"《临江》巡回演唱会 · "+city+"站"+(i===0?"（特别加场：舞台与弦乐联合演出）":""),
      city,venue:city+"城市艺术中心实验剧场",date:"2026-09-"+String(i<3?22:1+i%27).padStart(2,"0"),time:"19:30",price:380+i,
      status:"watched",recordState:"normal",category:"concert",artists:[artist],lineup:[],companions:[],tags:["主题：临江"],setlist:[],favorite:false,
      colors:["#285e69","#cadcd6"],media:[{id:id+"-p",recordId:id,kind:"poster",src:poster.toDataURL(),width:90,height:125,source:"local",createdAt:stamp,updatedAt:stamp}],createdAt:stamp,updatedAt:stamp});
   }tx.oncomplete=ok;tx.onerror=()=>fail(tx.error);
   });db.close();
  });
  await page.evaluate(()=>localStorage.setItem("live-memory-v3-display-layout",JSON.stringify({listColumns:1})));
  await page.reload();await page.locator("#v3-real-archive-controls").waitFor();
  const choose=async(name)=>{
   const btn=page.getByRole("button",{name,exact:true});
   if(await btn.count())await btn.first().click();
   else await page.getByLabel("更多档案视图").selectOption(name);
  };
  for(const [name,selector,slug] of [["列表",".v3-real-index-list","list"],["城市/场馆",".v3-collection-places-grid","places"],["时间线",".v3-real-timeline","timeline"],["日历",".v3-calendar-spread","calendar"],["巡演主题",".v3-tour-catalog","tour"]]){
   await choose(name);const view=page.locator(selector).first();await view.waitFor();await page.evaluate(()=>document.fonts.ready);
   if(snapshot)await page.screenshot({path:path.join(snapshot,width+"-"+slug+".jpg"),quality:80});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"page overflow: "+width+" "+name);
   if(slug==="list"){
    const row=view.locator(".v3-real-index-row").first();
    const box=await row.boundingBox();assert.ok(box.height<=106,JSON.stringify({width,name,box}));
    const date=await row.locator("time").boundingBox();assert.ok(date&&date.x-box.x<Math.max(230,box.width*.68),"date at remote edge: "+width);
    const columns=()=>view.evaluate(n=>getComputedStyle(n).gridTemplateColumns.split(/\s+/).length);
    assert.equal(await view.getAttribute("data-list-columns"),"auto");
    assert.equal(await columns(),width===2048?3:width===1280?2:1);
    await page.locator(".v3-archive-display-menu summary").click();
    const layout=page.getByRole("combobox",{name:"列表列数"});
    assert.deepEqual(await layout.locator("option").evaluateAll(nodes=>nodes.map(n=>n.value)),["auto","1","2","3"]);
    await layout.selectOption("3");assert.equal(await columns(),width>=1280?3:2);
    await layout.selectOption("1");assert.equal(await columns(),1);
    await page.reload();await view.waitFor();
    assert.equal(await columns(),1);assert.equal(await view.getAttribute("data-list-columns"),"1");
    await row.locator(".v3-real-index-heading").click();await page.getByRole("button",{name:"关闭档案详情"}).click();
   }
   if(slug==="places"){
    const city=view.locator("article").filter({has:page.getByRole("heading",{name:"北京",exact:true})});
    assert.equal(await city.locator("[data-v3-record-id]").count(),3);
    await city.getByRole("button",{name:/展开/}).click();assert.equal(await city.locator("[data-v3-record-id]").count(),12);
    assert.deepEqual(await city.locator(".v3-city-shows").evaluate(n=>[n.scrollWidth<=n.clientWidth+1,n.scrollHeight<=n.clientHeight+1]),[true,true]);
    await page.waitForFunction(()=>{const cards=[...document.querySelectorAll(".v3-collection-places-grid>article")].map(n=>n.getBoundingClientRect());return cards.every((a,i)=>cards.slice(i+1).every(b=>Math.abs(a.x-b.x)>2||a.bottom<=b.top+1||b.bottom<=a.top+1));});
    await city.locator("[data-v3-record-id]").last().click();await page.getByRole("button",{name:"关闭档案详情"}).click();
    const toggle=city.getByRole("button",{name:/收起/});if(await toggle.count())await toggle.click();
   }
   if(slug==="timeline"){
    const rows=view.locator("button");const first=await rows.first().boundingBox(),second=await rows.nth(1).boundingBox();
    assert.ok(first.height<=90&&second.y>first.y&&Math.abs(first.x-second.x)<1,JSON.stringify({width,first,second}));
   }
   if(slug==="calendar"){
    const days=view.locator(".v3-collection-calendar-grid [role=gridcell]");
    const heights=await days.evaluateAll(ns=>ns.map(n=>n.getBoundingClientRect().height));assert.ok(Math.max(...heights)-Math.min(...heights)<2);
    await page.getByRole("button",{name:/^9月22日，/}).click();
    assert.equal(await view.locator(".v3-collection-agenda-item").count(),4);
    await page.getByRole("button",{name:"查看整月"}).click();assert.equal(await view.locator(".v3-collection-agenda-item").count(),26);
    await page.getByRole("button",{name:"下个月"}).click();await view.getByText("本月还没有演出记录").waitFor();
    await page.getByRole("button",{name:"上个月"}).click();assert.equal(await view.locator(".v3-collection-agenda-item").count(),26);
    await page.getByRole("combobox",{name:"选择演出月份"}).selectOption("8");
    await view.getByText("本月还没有演出记录").waitFor();
    await page.getByRole("combobox",{name:"选择演出月份"}).selectOption("9");
    await page.getByRole("button",{name:"年视图"}).click();
    const year=page.getByRole("region",{name:"2026年演出日历"});
    assert.equal(await year.locator(".v3-year-month").count(),12);
    assert.equal(await year.locator(".v3-year-days i[data-active=true]").count(),23);
    if(snapshot)await page.screenshot({path:path.join(snapshot,width+"-year.jpg"),quality:80});
    await page.getByRole("button",{name:"上一年"}).click();
    await page.getByRole("region",{name:"2025年演出日历"}).waitFor();
    await page.getByRole("combobox",{name:"选择演出年份"}).selectOption("2026");
    await year.getByRole("button",{name:"2026年9月，26场演出"}).click();
    assert.equal(await view.locator(".v3-collection-agenda-item").count(),26);
    const jump=page.getByRole("textbox",{name:"输入年份或年月"});
    await jump.fill("2026-14");await jump.press("Enter");assert.match(await page.getByRole("alert").textContent(),/有效年份/);
    await jump.fill("2027年9月");await jump.press("Enter");await view.getByText("本月还没有演出记录").waitFor();
    assert.equal(await page.getByRole("combobox",{name:"选择演出年份"}).inputValue(),"2027");
    await jump.fill("2026");await jump.press("Enter");await year.waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   }
   if(slug==="tour"){
    const groups=await view.locator(".v3-tour-artist").evaluateAll(ns=>ns.map(n=>n.getBoundingClientRect().toJSON()));
    const columns=new Map();for(const b of groups){const x=Math.round(b.x);columns.set(x,[...(columns.get(x)||[]),b]);}
    if(width>=1280)assert.ok(columns.size>=Math.floor((width-100)/340),"available desktop shelves left unused");
    for(const list of columns.values()){list.sort((a,b)=>a.y-b.y);for(let i=1;i<list.length;i++){const gap=list[i].y-list[i-1].bottom;assert.ok(gap>=-1&&gap<=28,"overlapping or empty tour shelf: "+width+" "+gap);}}
    const long=view.locator(".v3-tour-artist").filter({has:page.getByRole("heading",{name:"林音",exact:true})});
    assert.equal(await long.locator(".v3-tour-sessions li").count(),5);
    await long.getByRole("button",{name:/展开其余/}).click();assert.equal(await long.locator(".v3-tour-sessions li").count(),13);
   }
  }await ctx.close();console.log(width+" verified");
 }
}finally{await browser.close();await server?.close();}
