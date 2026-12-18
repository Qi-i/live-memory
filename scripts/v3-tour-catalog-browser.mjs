import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
import path from "node:path";
import {chromium} from "playwright";
import {createServer} from "vite";

const fixture=`
import React from "react";
import {createRoot} from "react-dom/client";
import {V3ArchiveCollections} from "/src/ui/real/V3ArchiveCollections.tsx";
import {blankRecord} from "/src/seeds.ts";
import "/src/ui/real/adaptivePoster.css";
import "/src/ui/real/v3Collections.css";
import "/src/qidesign-v2.app.css";
const now="2026-06-01T08:00:00Z";
const canvas=document.createElement("canvas");canvas.width=96;canvas.height=144;
const ctx=canvas.getContext("2d");ctx.fillStyle="#344b61";ctx.fillRect(0,0,96,144);
ctx.fillStyle="#f8eaca";ctx.font="bold 15px sans-serif";ctx.fillText("LIVE",23,70);
const image=canvas.toDataURL();
const artists=["陈晨","林音","郭宁","苏扬","罗舟","薛若"];
const cities=["北京","上海","深圳","杭州","武汉"];
function show(artist,theme,index,id){
  const date="2026-05-0"+(index+1);
  return {...blankRecord(),id,artists:[artist],title:theme?artist+"《"+theme+"》演唱会":artist+"演唱会",
    date,city:cities[index],venue:cities[index]+"体育馆",category:"concert",status:"watched",
    media:[{id:id+"-p",recordId:id,kind:"poster",src:image,width:96,height:144,source:"local",createdAt:now,updatedAt:now}]};
}
const solo=show(artists[1],"白夜回声",0,"solo");
const many=Array.from({length:5},(_,i)=>show(artists[0],"海风来信",i,"many"+i));
const others=[...artists.slice(2).map((a,i)=>show(a,"新的旅程",i,"other"+i)),show("许萤","",0,"pending")];
const single=new URLSearchParams(location.search).has("single");
window.historyCalls=[];
function App(){
 const [records,setRecords]=React.useState(single?[solo]:[...many,solo,...others]);
 return React.createElement("main",{className:"v3-workspace-shell","data-v3-surface":"editorial"},
  React.createElement(V3ArchiveCollections,{mode:"巡演主题",records,
   onOpen:id=>window.historyCalls.push(["open",id]),
   onEdit:row=>window.historyCalls.push(["edit",row.id]),onShare:()=>{},
   onShareGroup:(rows,title)=>window.historyCalls.push(["share",rows.map(row=>row.id),title]),
   onConfirmTheme:async (rows,artist,name)=>{
    window.historyCalls.push(["rename",rows.map(row=>row.id),artist,name]);
    setRecords(old=>old.map(r=>rows.some(row=>row.id===r.id)?{...r,tags:["主题："+name]}:r));
   }
  }));
}
createRoot(document.getElementById("app")).render(React.createElement(App));
`;
const server=await createServer({configLoader:"runner",server:{host:"127.0.0.1",port:0},plugins:[{
  name:"tour-catalog-fixture",
  resolveId(id){if(id==="virtual:tour-catalog-test")return "\0"+id;},
  load(id){if(id==="\0virtual:tour-catalog-test")return fixture;},
}]});
await server.listen();
const origin="http://127.0.0.1:"+server.httpServer.address().port;
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
  for(const width of [2048,390]){
    const page=await browser.newPage({viewport:{width,height:width>500?1080:844}});
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.route("**/tour-catalog-test.html*",route=>route.fulfill({contentType:"text/html; charset=utf-8",
      body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:system-ui;color:#182022;background:#f4f5f6}main.v3-workspace-shell{display:block;padding:14px;--v3-ink:#182022;--v3-muted:#5c6870;--v3-card-bg:white;--v3-card-border:#d8dee2;--v3-control-bg:#f5f6f8;--v3-accent:#813519;--v3-accent-tint:#f4eae6}</style><div id="app"></div><script type="module" src="/live-memory/@id/__x00__virtual:tour-catalog-test"></script>'}));
    for(const scenario of ["single","catalog"]){
      await page.goto(origin+"/live-memory/tour-catalog-test.html"+(scenario==="single"?"?single=1":""));
      const one=page.locator(".v3-tour-card").filter({hasText:"白夜回声"});
      await one.waitFor();
      const box=await one.boundingBox();
      assert.ok(box.width<=440&&box.height<=160,JSON.stringify({width,scenario,box}));
      assert.equal(await one.locator(".v3-collection-artwork").count(),1);
      assert.equal(await one.locator(".v3-tour-show").count(),1);
      assert.equal(await one.locator(".v3-tour-footer-tools").count(),0);
      const actionBoxes=await one.locator(".v3-tour-actions>button").evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().toJSON()));
      assert.equal(actionBoxes.length,3);
      assert.equal(new Set(actionBoxes.map(rect=>rect.y)).size,1);
      assert.ok(actionBoxes.every(rect=>rect.height>=29&&rect.x+rect.width<=box.x+box.width));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      if(process.env.TOUR_VISUAL_DIR){
        await mkdir(process.env.TOUR_VISUAL_DIR,{recursive:true});
        await page.screenshot({path:path.join(process.env.TOUR_VISUAL_DIR,`${width}-${scenario}.jpg`),quality:65});
      }
      if(scenario==="single"){
        await one.getByRole("button",{name:"更改主题",exact:true}).click();
        await one.getByRole("textbox",{name:"更改本场主题",exact:true}).fill("白夜回响");
        await one.getByRole("button",{name:"保存本场主题",exact:true}).click();
        await page.getByRole("heading",{name:"白夜回响",exact:true}).waitFor();
        assert.deepEqual(await page.evaluate(()=>window.historyCalls),[["rename",["solo"],"林音","白夜回响"]]);
        continue;
      }
      const multi=page.locator(".v3-tour-card").filter({hasText:"海风来信"});
      assert.equal(await multi.locator(".v3-collection-artwork").count(),1);
      assert.equal(await multi.locator(".v3-tour-show").count(),5);
      const layout=await page.locator(".v3-tour-artist").evaluateAll(items=>items.map(node=>node.getBoundingClientRect().x));
      assert.ok(width>500?new Set(layout).size>=4:new Set(layout).size===1);
      await multi.getByRole("button",{name:/查看 深圳/}).click();
      await multi.getByRole("button",{name:"分享主题",exact:true}).click();
      await multi.getByText("编辑场次",{exact:true}).click();
      await multi.getByRole("button",{name:/上海/}).filter({hasText:"编辑"}).click();
      await multi.getByRole("button",{name:"批量确认 / 更名",exact:true}).click();
      await multi.getByRole("textbox",{name:"批量确认主题"}).fill("海上回声");
      await multi.getByRole("button",{name:"保存这些场次",exact:true}).click();
      await page.getByRole("heading",{name:"海上回声",exact:true}).waitFor();
      const calls=await page.evaluate(()=>window.historyCalls);
      assert.equal(calls[0][1],"many2");
      assert.equal(calls[1][1].length,5);
      assert.equal(calls[2][1],"many1");
      assert.equal(calls[3][1].length,5);
      await page.getByRole("button",{name:"待确认",exact:true}).click();
      assert.equal(await page.locator(".v3-tour-card").count(),1);
      await page.getByRole("button",{name:"待确认",exact:true}).click();
      await page.getByRole("combobox",{name:"巡演艺人"}).selectOption("林音");
      assert.equal(await page.locator(".v3-tour-card").count(),1);
      await page.getByRole("heading",{name:"白夜回声",exact:true}).waitFor();
    }
    await page.close();
  }
  console.log("Tour catalog Edge: compact single and multi cards, four desktop columns, mobile one column, one cover for five dates; open/edit/share/rename/filter verified.");
}finally{await browser?.close();await server.close();}
