import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
import path from "node:path";
import {chromium} from "playwright";
import {createServer} from "vite";

const fixture=`
import React from "react";
import {createRoot} from "react-dom/client";
import {ShareStudio} from "/src/shareStudio.tsx";
import {blankRecord} from "/src/seeds.ts";
import "/src/ui/real/v3ShareStudio.css";
const colors=["#99232b","#1c639a","#432459","#136447","#bd651b"];
function artwork(i,w,h){
  const canvas=document.createElement("canvas");
  canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext("2d");
  ctx.fillStyle=colors[i];ctx.fillRect(0,0,w,h);
  ctx.fillStyle="#fff";ctx.fillRect(0,0,w,14);ctx.fillRect(0,h-14,w,14);
  ctx.font="bold 32px sans-serif";ctx.fillText("LIVE",17,100);ctx.fillText(String(i+1),50,h-56);
  return canvas.toDataURL("image/png");
}
const now="2026-06-08T09:00:00Z";
const records=colors.map((color,i)=>{
  const id="test-"+i,width=[120,141,128,115,153][i],height=224;
  return {...blankRecord(),id,artists:["Artist "+i],title:"海报 "+(i+1),
    date:"2026-05-0"+(7-i),status:"watched",city:"北京",venue:"测试场馆",
    media:[{id:id+"-poster",recordId:id,kind:"poster",source:"local",width,height,
      createdAt:now,updatedAt:now,src:artwork(i,width,height)}]};
});
function App(){
  const [format,setFormat]=React.useState("adaptive-portrait");
  return React.createElement(ShareStudio,{records,format,setFormat,experience:"v3",onClose(){},
    onOpenMapSettings(){},mapSettings:{provider:"none",amapKey:"",amapSecurityCode:"",baiduAk:""}});
}
createRoot(document.getElementById("app")).render(React.createElement(App));
`;
const server=await createServer({configLoader:"runner",server:{host:"127.0.0.1",port:0},plugins:[{
  name:"editorial-fixture",
  resolveId(id){if(id==="virtual:share-editorial-test")return "\0"+id;},
  load(id){if(id==="\0virtual:share-editorial-test")return fixture;},
}]});
await server.listen();
const origin="http://127.0.0.1:"+server.httpServer.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
try {
  for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
    const page=await browser.newPage({viewport,acceptDownloads:true});
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.route("**/editorial-browser-test.html",route=>route.fulfill({contentType:"text/html; charset=utf-8",
      body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:system-ui}</style><div id="app"></div><script type="module" src="/live-memory/@id/__x00__virtual:share-editorial-test"></script>'}));
    await page.goto(origin+"/live-memory/editorial-browser-test.html");
    await page.getByRole("button",{name:"精选画报",exact:true}).click();
    await page.locator(".is-editorial").first().waitFor();
    assert.equal(await page.locator(".is-editorial").count(),5);
    assert.equal(await page.locator(".is-editorial figcaption").count(),0);
    assert.equal(await page.locator(".share-workbench-details[open]").count(),0);
    await page.getByRole("combobox",{name:"主海报"}).selectOption("test-3");
    await page.locator(".is-editorial.is-hero img[alt='海报 4']").waitFor();
    const ratios=viewport.width>500?["横版 16:9","横版 4:3","竖版 3:4","竖版 9:16","方形 1:1"]:["横版 16:9","竖版 9:16"];
    const arrangements=[];
    for(const ratio of ratios){
      await page.getByRole("button",{name:ratio,exact:true}).click();
      await page.locator(".is-editorial.is-hero img[alt='海报 4']").waitFor();
      const geometry=await page.locator(".is-editorial").evaluateAll(nodes=>nodes.map(node=>{
        const image=node.querySelector("img");
        return {x:parseFloat(node.style.left),y:parseFloat(node.style.top),w:parseFloat(node.style.width),
          h:parseFloat(node.style.height),fit:getComputedStyle(image).objectFit,aspect:image.naturalWidth/image.naturalHeight};
      }));
      assert.ok(geometry.every(g=>g.fit==="contain"&&g.h>40&&g.w>40));
      arrangements.push(geometry.map(g=>[Math.round(g.x),Math.round(g.y),Math.round(g.w),Math.round(g.h)]));
      if(process.env.SHARE_VISUAL_DIR&&["横版 16:9","竖版 9:16"].includes(ratio)){
        await mkdir(process.env.SHARE_VISUAL_DIR,{recursive:true});
        await page.locator(".share-studio-stage").evaluate(el=>el.scrollTo(0,0));
        await page.screenshot({path:path.join(process.env.SHARE_VISUAL_DIR,`${viewport.width}-${ratio.includes("16:9")?"landscape":"portrait"}.jpg`),quality:65});
      }
      const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"下载 PNG",exact:true}).click()]);
      const chunks=[];
      for await(const c of await download.createReadStream())chunks.push(c);
      const bytes=Buffer.concat(chunks);
      assert.equal(bytes.toString("ascii",1,4),"PNG");
      const colorCheck=await page.evaluate(async({base64,geometry})=>{
        const image=new Image();image.src="data:image/png;base64,"+base64;await image.decode();
        const preview=document.querySelector(".share-preview");
        const area=document.querySelector(".share-layout-canvas-magazine");
        const cv=document.createElement("canvas");cv.width=image.width;cv.height=image.height;
        const ctx=cv.getContext("2d");ctx.drawImage(image,0,0);
        const sample=(x,y)=>Array.from(ctx.getImageData(Math.round(x),Math.round(y),1,1).data.slice(0,3));
        const ox=parseFloat(area.style.left),oy=parseFloat(area.style.top);
        return {dimensions:[image.width,image.height],preview:[parseFloat(preview.style.width),parseFloat(preview.style.height)],
          colors:geometry.map(g=>sample(ox+g.x+g.w/2,oy+g.y+g.h*.55)),
          edges:geometry.map(g=> {
            const fitted=Math.min(g.h,g.w/g.aspect);
            return [sample(ox+g.x+g.w/2,oy+g.y+(g.h-fitted)/2+3),
              sample(ox+g.x+g.w/2,oy+g.y+(g.h+fitted)/2-3)];
          })};
      },{base64:bytes.toString("base64"),geometry});
      assert.deepEqual(colorCheck.dimensions,colorCheck.preview);
      assert.deepEqual(colorCheck.colors[0],[19,100,71],`Lead poster remains in PNG at ${ratio}`);
      assert.equal(new Set(colorCheck.colors.map(c=>c.join(","))).size,5);
      assert.ok(colorCheck.edges.flat().every(pixel=>pixel.every(channel=>channel>248)),`All poster top/bottom edge marks survive ${ratio}`);
      await page.getByRole("button",{name:"下载 PNG",exact:true}).waitFor({timeout:4500});
    }
    assert.equal(new Set(arrangements.map(x=>JSON.stringify(x))).size,ratios.length);
    assert.ok(await page.evaluate(()=>document.querySelector(".share-studio-stage").scrollWidth<=innerWidth));
    const preview=await page.locator(".share-preview-area").boundingBox();
    const controls=await page.locator(".share-studio-panel").boundingBox();
    assert.ok(viewport.width>500?preview.width>controls.width*2:preview.y<controls.y,JSON.stringify({viewport,preview,controls}));
    await page.close();
  }
  console.log("Editorial ShareStudio: desktop and mobile, five distinct uncropped originals, change lead, responsive ratios, and real PNG parity.");
} finally {await browser.close();await server.close();}
