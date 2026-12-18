import assert from "node:assert/strict";
import {chromium} from "playwright";
const target=process.env.ARCHIVE_BROWSER_URL||"http://127.0.0.1:4286/live-memory/?v3-real-workspace=1";
const browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE});
const base=new URL(target);
assert.ok(["localhost","127.0.0.1","[::1]"].includes(base.hostname),"synthetic archive test must target loopback");
async function seed(page){
 await page.evaluate(async()=>{
  const db=await new Promise((ok,fail)=>{const r=indexedDB.open("echo-archive-v2:device-local",1);r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)});
  await new Promise((ok,fail)=>{
   const tx=db.transaction("records","readwrite"),stamp="2026-09-01T00:00:00Z";
   const colors=[["#21304c","#dd7352"],["#5a725b","#edcb91"],["#8b4640","#e8c9a2"]];
   for(let i=0;i<12;i++){
    const [bg,fg]=colors[i%3],id="ticket-proof-"+i;
    const paint=document.createElement("canvas");paint.width=240;paint.height=360;
    const g=paint.getContext("2d");g.fillStyle=bg;g.fillRect(0,0,240,360);
    g.fillStyle=fg;g.beginPath();g.arc(165,134,92,0,Math.PI*2);g.fill();g.fillStyle="#fff";
    g.font="26px sans-serif";g.fillText("LIVE / "+(i+1),16,320);const poster=paint.toDataURL("image/png");
    tx.objectStore("records").put({schemaVersion:2,id,title:i%3===0?"城市之声 · 仲夏夜音乐会特别场与管弦乐团四季组曲现场实演":"回响 "+(i+1),category:"concert",status:"watched",recordState:"normal",date:"2026-09-"+String(28-i).padStart(2,"0"),time:"19:30",city:"北京",venue:i%4===1?"国家大剧院台湖舞美艺术中心演艺厅":"音乐厅",artists:["示例乐团"],lineup:[],companions:[],tags:[],setlist:[],media:i===11?[]:[{id:id+"-p",recordId:id,kind:"poster",src:poster,width:240,height:360,createdAt:stamp,updatedAt:stamp}],favorite:false,seat:i!==11&&i%2?"二层 · 三排12座":"",price:i===11?null:180+i*10,colors:[bg,fg],createdAt:stamp,updatedAt:stamp});
   }
   tx.oncomplete=ok;tx.onerror=()=>fail(tx.error);
  });db.close();
 });await page.reload();
}
async function watchMatches(page){
 const size=await page.locator(".v3-real-topbar-actions").evaluate(el=>{
  const spec=e=>{const s=getComputedStyle(e);return [s.borderTopLeftRadius,e.getBoundingClientRect().height,s.fontSize]};
  return [spec(el.querySelector(".ticket-watch-entry")),spec(el.querySelector(".v3-real-action-primary"))];
 });assert.deepEqual(size[0],size[1],JSON.stringify(size));return size[0];
}
async function mode(page,name){
 const nav=page.locator(".v3-view-library");
 if(await nav.isVisible())await nav.getByRole("button",{name,exact:true}).click();
 else {const sel=page.getByLabel("更多档案视图");if(await sel.locator("option").evaluateAll(opts=>opts.some(o=>o.value===name)))await sel.selectOption(name);else await page.getByRole("button",{name,exact:true}).filter({visible:true}).first().click();}
}
async function screenshot(page,id){if(process.env.ARCHIVE_LAYOUT_PROOF)await page.screenshot({path:process.env.ARCHIVE_LAYOUT_PROOF+"-"+id+".png",animations:"disabled"});}
try {
 for(const width of [2048,1280,390]){
  const ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:"block"});
  await ctx.addInitScript(()=>localStorage.setItem("live-memory-device-only-v1","1"));
  const page=await ctx.newPage();
  await page.goto(target);await page.locator("#v3-real-archive-controls").waitFor();await seed(page);
  const cards=page.locator(".v3-real-poster-card");await cards.first().waitFor();
  await page.waitForFunction(()=>document.querySelector(".v3-real-poster-card img")?.naturalWidth===240);
  if(width===2048){
   const layout=page.locator("#v3-real-archive-controls .v3-archive-display-menu > summary");
   await layout.click();await page.getByLabel("海报每行数量").selectOption("6");await layout.click();
  }
  const control=await watchMatches(page);
  const row=await cards.evaluateAll(items=>{
   const info=el=>el.getBoundingClientRect();
   const top=info(items[0]).top;
   return items.filter(el=>Math.abs(info(el).top-top)<2).map(el=>{
    const local=q=>info(el.querySelector(q)),ticket=local(".v3-poster-ticket-line"),price=local(".v3-ticket-price");
    return {y:local(".v3-copy-date").top,context:local(".v3-copy-context").top,foot:ticket.top,priceEnd:ticket.right-price.right,title:local(".v3-real-poster-meta>strong").height,height:info(el).height,after:info(el).bottom-ticket.bottom,fullTitle:el.querySelector("strong").textContent};
   });
  });
  assert.ok(row.length>=2);
  for(const k of ["y","context","foot","priceEnd"])assert.ok(Math.max(...row.map(x=>x[k]))-Math.min(...row.map(x=>x[k]))<=1,`${width} ${k} ${JSON.stringify(row)}`);
  assert.ok(row.every(x=>x.priceEnd<=1 && x.after>=0 && x.after<18),JSON.stringify(row));
  await screenshot(page,width+"-posters");
  if(width===390){
   const layout=page.locator("#v3-real-archive-controls .v3-archive-display-menu > summary");
   await layout.click();await page.getByLabel("票价",{exact:true}).uncheck();await layout.click();
   assert.equal(await cards.locator(".v3-ticket-price").count(),0);assert.ok(await cards.locator(".v3-ticket-seat").count()>0);
  }
  await mode(page,"票根");const tickets=page.locator(".v3-collection-stub");await tickets.first().waitFor();
  const ticket=await tickets.evaluateAll(cards=>{const rect=e=>e.getBoundingClientRect();const r=rect(cards[0]);return {cols:cards.filter(c=>Math.abs(rect(c).top-r.top)<2).length,w:r.width,h:r.height,foot:rect(cards[0].querySelector(".v3-card-foot-bar")).bottom,title:rect(cards[0].querySelector("h3")).height,whitespace:r.bottom-rect(cards[0].querySelector(".v3-card-foot-bar")).bottom,overflow:cards.some(c=>c.scrollWidth>c.clientWidth+1),pageOverflow:document.documentElement.scrollWidth>innerWidth};});
  assert.ok(!ticket.pageOverflow&&!ticket.overflow&&ticket.h<195&&ticket.whitespace<34,JSON.stringify(ticket));if(width===2048)assert.ok(ticket.cols>=4);if(width===390)assert.equal(ticket.cols,1);
  assert.equal(await tickets.last().locator(".v3-card-foot-bar").count(),0);
  await screenshot(page,width+"-stubs");
  await tickets.first().getByRole("button",{name:/^城市之声/}).focus();await page.keyboard.press("Enter");await page.getByRole("dialog",{name:/档案详情/}).waitFor();await page.keyboard.press("Escape");
  for(const name of ["统计","城市"]){const nav=page.getByRole("button",{name,exact:true}).filter({visible:true}).first();await nav.click();await watchMatches(page);}
  await page.getByLabel("更多工具").click();await page.getByRole("button",{name:"数据与设置",exact:true}).click();
  const settingsControl=await watchMatches(page);
  await page.getByRole("group",{name:"外观模式"}).getByRole("button",{name:"深色",exact:true}).click();await watchMatches(page);
  console.log(JSON.stringify({width,control,settingsControl,alignedPosters:row.length,ticket}));await ctx.close();
 }
}finally{await browser.close();}
