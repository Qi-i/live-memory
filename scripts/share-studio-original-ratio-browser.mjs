import assert from "node:assert/strict";
import {chromium} from "playwright";
import {createServer} from "vite";
// No account/session or real record data is loaded. Colored edge-marked
// posters make accidental cropping and the PNG/preview pixel parity measurable.
const fixture=`
import React from "react";
import {createRoot} from "react-dom/client";
import {ShareStudio} from "/src/shareStudio.tsx";
import {blankRecord} from "/src/seeds.ts";
import "/src/ui/real/v3ShareStudio.css";
function artwork(i,w,h){
  const cv=document.createElement("canvas");cv.width=w;cv.height=h;
  const c=cv.getContext("2d");c.fillStyle="hsl("+(i*27)+",65%,35%)";c.fillRect(0,0,w,h);
  c.fillStyle="#fff";c.fillRect(0,0,w,12);c.fillRect(0,h-12,w,12);c.fillRect(0,0,12,h);c.fillRect(w-12,0,12,h);
  c.fillStyle="#fff";c.font="bold 24px sans-serif";c.fillText("LIVE "+i,20,48);return cv.toDataURL("image/png");
}
const records=Array.from({length:13},(_,i)=>{
 const id="share-fixture-"+i,w=[140,168,150,162,130][i%5],h=[220,230,200][i%3];
 return {...blankRecord(),id,artists:["Artist "+i],title:"演出标题 "+i,date:"2026-12-"+String(i+1).padStart(2,"0"),status:"watched",city:"城市 "+i,
 venue:"测试场馆",media:[{id:id+"-poster",recordId:id,kind:"poster",source:"local",src:artwork(i,w,h),width:w,height:h,createdAt:"2026-12-20",updatedAt:"2026-12-20"}]};
});
function App(){const [format,setFormat]=React.useState("portrait-3-4");return React.createElement(ShareStudio,{records,format,setFormat,experience:"v3",onClose(){},onOpenMapSettings(){},mapSettings:{provider:"none",amapKey:"",amapSecurityCode:"",baiduAk:""}})}
createRoot(document.getElementById("app")).render(React.createElement(App));
`;
const server=await createServer({configLoader:"runner",server:{host:"127.0.0.1",port:0},plugins:[{
 name:"share-metadata-fixture",resolveId(id){if(id==="virtual:share-metadata-test")return "\0"+id;},
 load(id){if(id==="\0virtual:share-metadata-test")return fixture;}
}]});
await server.listen();
const origin="http://127.0.0.1:"+server.httpServer.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
try{
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  const page=await browser.newPage({viewport,acceptDownloads:true});
  await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.route("**/share-metadata-fixture.html",r=>r.fulfill({contentType:"text/html; charset=utf-8",body:'<!doctype html><meta name="viewport" content="width=device-width"><style>*{box-sizing:border-box}body{margin:0;font-family:system-ui}</style><div id="app"></div><script type="module" src="/live-memory/@id/__x00__virtual:share-metadata-test"></script>'}));
  await page.goto(origin+"/live-memory/share-metadata-fixture.html");
  const preview=page.locator(".share-preview");
  const exact=preview.locator(".share-exact-preview.is-ready");
  await exact.waitFor();
  assert.equal(await preview.locator("h1").innerText(),"2026 · 13 场演出");
  assert.equal(await preview.locator(".share-preview-brand").count(),1);
  assert.doesNotMatch(await preview.innerText(),/最早在前|最新在前|我的现场档案|GitHub/);
  await page.locator("summary").filter({hasText:"配色与显示"}).click();
  const labels=["海报标题","演出日期","城市","艺人"];
  for(const label of labels){const box=page.getByLabel(label,{exact:true});if(await box.isChecked())await box.uncheck();}
  await exact.waitFor();
  assert.equal(await preview.locator("figcaption").count(),0);
  const bare=await exact.evaluate(c=>c.toDataURL());
  const geometry=()=>preview.locator(".share-layout-poster").evaluateAll(nodes=>nodes.map(n=>({x:parseFloat(n.style.left),y:parseFloat(n.style.top),w:parseFloat(n.style.width),h:parseFloat(n.style.height),ratio:n.querySelector("img").naturalWidth/n.querySelector("img").naturalHeight,fit:getComputedStyle(n.querySelector("img")).objectFit})));
  const initial=await geometry();assert.equal(initial.length,13);
  assert.ok(initial.every(g=>g.fit==="contain"&&Math.abs(g.w/g.h-g.ratio)<.01));
  for(const [label,kind,match] of [["海报标题","title","演出标题 "],["演出日期","meta","2026-12-"],["城市","meta","城市 "],["艺人","artists","Artist "]]){
   const box=page.getByLabel(label,{exact:true});
   await box.check();await exact.waitFor();
   assert.equal(await preview.locator("figcaption").count(),13);
   const lines=await preview.locator("figcaption").first().locator("span").allTextContents();
   assert.equal(lines.length,1);assert.ok(lines[0].includes(match));
   assert.equal(await preview.locator("figcaption .share-detail-"+kind).count(),13);
   assert.deepEqual(await geometry(),initial,"overlay must not reserve caption height or change poster layout");
   assert.notEqual(await exact.evaluate(c=>c.toDataURL()),bare,"each selected field changes actual rendered pixels");
   await box.uncheck();await exact.waitFor();
   assert.equal(await exact.evaluate(c=>c.toDataURL()),bare,"unchecked field leaves no overlay");
  }
  await page.getByLabel("海报标题",{exact:true}).check();
  await page.getByLabel("演出日期",{exact:true}).check();
  await page.getByLabel("城市",{exact:true}).check();
  await page.getByLabel("艺人",{exact:true}).check();
  await exact.waitFor();
  assert.equal(await preview.locator("figcaption").first().locator("span").count(),3);
  const verifyDownload=async()=>{
   const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"下载 PNG",exact:true}).click()]);
   const chunks=[];for await(const chunk of await download.createReadStream())chunks.push(chunk);
   const same=await page.evaluate(async b64=>{
    const img=new Image();img.src="data:image/png;base64,"+b64;await img.decode();
    const a=document.querySelector(".share-exact-preview.is-ready");const b=document.createElement("canvas");
    b.width=img.width;b.height=img.height;b.getContext("2d").drawImage(img,0,0);
    if(a.width!==b.width||a.height!==b.height)return false;
    const x=a.getContext("2d").getImageData(0,0,a.width,a.height).data,y=b.getContext("2d").getImageData(0,0,b.width,b.height).data;
    for(let i=0;i<x.length;i++)if(x[i]!==y[i])return false;return true;
   },Buffer.concat(chunks).toString("base64"));
   assert.ok(same,"rendered preview and exported PNG pixel-for-pixel equality");
   await page.getByRole("button",{name:"下载 PNG",exact:true}).waitFor({timeout:6000});
  };
  await verifyDownload();
  await page.getByRole("button",{name:"错落海报墙",exact:true}).click();await exact.waitFor();
  assert.equal(await preview.locator(".share-layout-poster").count(),13,"layout switch must keep selected records");
  const varied=await geometry();assert.ok(new Set(varied.map(g=>Math.round(g.h))).size>1,"editorial wall varies size");
  assert.ok(varied.every(g=>Math.abs(g.w/g.h-g.ratio)<.01));
  await verifyDownload();
  await page.getByRole("button",{name:"智能竖版",exact:true}).click();await exact.waitFor();
  const area=await preview.locator(".share-layout-canvas").evaluate(e=>({w:parseFloat(e.style.width),h:parseFloat(e.style.height)}));
  const adaptive=await geometry();
  const bounds={x:Math.min(...adaptive.map(g=>g.x)),y:Math.min(...adaptive.map(g=>g.y)),r:Math.max(...adaptive.map(g=>g.x+g.w)),b:Math.max(...adaptive.map(g=>g.y+g.h))};
  assert.ok(bounds.x<=10&&bounds.y<=10&&area.w-bounds.r<=10&&area.h-bounds.b<=10,"adaptive canvas must not leave large margins");
  assert.ok(await page.evaluate(()=>document.querySelector(".share-studio-stage").scrollWidth<=innerWidth));
  console.log("Share metadata preview/PNG parity and original aspect",viewport,area,bounds);
  await page.close();
 }
}finally{await browser.close();await server.close();}
