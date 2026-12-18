import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const url = new URL(process.env.V3_REAL_AUDIT_URL || "http://127.0.0.1:4217/live-memory/?v3-real-workspace=1");
assert(["127.0.0.1", "localhost"].includes(url.hostname), "Fixture is local-only");
const output = "output/v3-city-layout";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({headless:true,
  ...(process.env.V3_BROWSER_EXECUTABLE ? {executablePath:process.env.V3_BROWSER_EXECUTABLE} : {}),
});
const locations=["北京","乌鲁木齐","郑州","福州","合肥","洛阳","太原","天津","武汉","西安"];
try {
  for (const [width, height] of [[2048,1085],[1280,720],[900,850],[390,844]]) {
    const context=await browser.newContext({viewport:{width,height}, serviceWorkers:"block"});
    const net=[], errors=[];
    await context.route("**/*",route=>{
      if(new URL(route.request().url()).origin===url.origin)return route.continue();
      net.push(new URL(route.request().url()).hostname);
      return route.abort();
    });
    await context.addInitScript(()=>{
      localStorage.setItem("live-memory-device-only-v1","1");
      localStorage.setItem("echoArchiveSettingsV2:device-local",JSON.stringify({map:{provider:"amap",amapKey:"layout-fixture"}}));
      globalThis.__mapConstructed = 0;
      globalThis.AMap={
        Map:class {
          constructor(host,options){
            this.host=host;globalThis.__mapConstructed++;
            host.dataset.testResponsive=String(options.resizeEnable);
            host.style.background="repeating-linear-gradient(130deg,#dbebe6 0 45px,#c2d9d1 46px 47px,#dce8e6 48px 65px)";
          }
          add(markers) {markers.forEach(({content},i)=>{
            Object.assign(content.style,{position:"absolute",left:`${15+(i%4)*18}%`,top:`${30+Math.floor(i/4)*22}%`});
            this.host.append(content);
          });}
          destroy(){this.host.replaceChildren();}
          on(){}
          setZoomAndCenter(){}
        },
        Marker:class {constructor({content}){this.content=content;} on(event,fn){this.content.addEventListener(event,fn);}},
      };
    });
    const page=await context.newPage();
    page.on("pageerror",error=>errors.push(error.message));
    await page.goto(url.toString(),{waitUntil:"domcontentloaded"});
    await page.locator("[data-ui-system=v3]").waitFor();
    await page.evaluate(async cities=>{
      await new Promise((resolve,reject)=>{
        const open=indexedDB.open("echo-archive-v2:device-local",1);
        open.onupgradeneeded=()=>{
          const s=open.result.createObjectStore("records",{keyPath:"id"});
          for(const index of ["date","city","category","status"])s.createIndex(index,index);
        };
        open.onerror=()=>reject(open.error);
        open.onsuccess=()=>{
          const db=open.result,tx=db.transaction("records","readwrite");
          for (let i=0;i<38;i++) {
            const city=cities[i%cities.length];
            tx.objectStore("records").put({schemaVersion:2,id:"city-layout-"+i,title:city+"演出 "+(i+1),
              city,venue:city+"测试场馆",date:"2026-09-"+String(i%28+1).padStart(2,"0"),status:"watched",
              recordState:"normal",category:"concert",artists:["测试艺人"],lineup:[],companions:[],tags:[],
              setlist:[],media:[],sourceChannel:"",favorite:false,colors:["#6671ab","#d2e2f2"],
              createdAt:"2026-09-27T00:00:00.000Z",updatedAt:"2026-09-27T00:00:00.000Z"});
          }
          tx.oncomplete=()=>{db.close();resolve();};
          tx.onerror=()=>reject(tx.error);
        };
      });
    },locations);
    await page.reload({waitUntil:"domcontentloaded"});
    const main=page.locator(".v3-workspace-content");
    const nav=(name)=>page.getByRole("button",{name,exact:true}).first();
    const measure=()=>main.evaluate(node=>({side:node.scrollWidth-node.clientWidth,height:node.clientHeight,bottom:node.getBoundingClientRect().bottom}));
    await main.getByText(/演出 1$/).first().waitFor();
    assert((await measure()).side<=1,"Archive no hidden horizontal flow");
    await page.screenshot({path:`${output}/archive-${width}.png`});
    if(await page.locator(".v3-view-library").isVisible())await nav("票夹").click();
    else await page.getByLabel("更多档案视图").selectOption("票夹");
    await page.locator(".v3-collection-wallet-grid").waitFor();
    assert((await measure()).side<=1,"Wallet no hidden horizontal flow");
    await page.screenshot({path:`${output}/wallet-${width}.png`});
    await nav("统计").click();
    await page.getByRole("heading",{name:"观演统计"}).waitFor();
    assert((await measure()).side<=1,"Stats no hidden horizontal flow");
    const gaps=await page.locator(".v3-breakdown-column").evaluateAll(columns=>columns.map(column=>{
      const [a,b]=Array.from(column.children,node=>node.getBoundingClientRect());
      return b.top-a.bottom;
    }));
    assert(gaps.length===2&&gaps.every(gap=>gap>=8&&gap<=16),"Stats stacks must not inherit the neighbor's taller card");
    await page.screenshot({path:`${output}/stats-${width}.png`});
    await nav("城市").click();
    const map=page.locator(".amap-map-shell");
    const host=map.locator(".amap-map-host");
    const sidebar=page.locator(".venue-ranking");
    await host.locator(".amap-poster-marker").first().waitFor();
    assert.equal(await host.getAttribute("data-test-responsive"),"true");
    assert.equal(await sidebar.locator(".venue-ranking-list>button").count(),locations.length);
    const left=await map.boundingBox(), right=await sidebar.boundingBox(), canvas=await host.boundingBox();
    assert(Math.abs(left.height-canvas.height)<=2,"Map canvas fills its frame");
    if(width>900){
      assert(Math.abs(left.y-right.y)<=1,"Desktop tops aligned");
      assert(Math.abs(left.y+left.height-right.y-right.height)<=1,"Desktop bottoms aligned");
      const free=(await measure()).bottom-(left.y+left.height);
      const gutter=await main.evaluate(el=>parseFloat(getComputedStyle(el).paddingBottom));
      assert(Math.abs(free-gutter)<=2,`Panel uses available height, reserving only the ${gutter}px page gutter (got ${free}px)`);
    } else {
      assert(right.y>=left.y+left.height+8,"Mobile stack");
      assert(left.height>=300&&left.height<=423,"Mobile map has independent height");
    }
    await page.screenshot({path:`${output}/cities-${width}.png`});
    const built=await page.evaluate(()=>globalThis.__mapConstructed);
    await host.locator(".amap-poster-marker").first().click();
    await sidebar.getByRole("region",{name:"地点演出"}).waitFor();
    assert(await sidebar.getByRole("button",{name:/返回列表/}).evaluate(button=>document.activeElement===button),"Keyboard focus follows selected details");
    assert.equal(await map.locator(".venue-place-picker").count(),0,"One place detail, not repeated over map");
    assert.equal(await page.evaluate(()=>globalThis.__mapConstructed),built,"Selection does not reinitialise the map");
    if(width>900)assert.equal(Math.round((await sidebar.boundingBox()).height),Math.round(right.height),"Details don't reflow map");
    await page.screenshot({path:`${output}/city-selected-${width}.png`});
    await sidebar.getByRole("button",{name:/返回列表/}).click();
    await sidebar.getByRole("button",{name:"场馆",exact:true}).click();
    assert.equal(await sidebar.getByRole("button",{name:"场馆",exact:true}).getAttribute("aria-pressed"),"true");
    await sidebar.getByRole("heading",{name:"场馆档案"}).waitFor();
    assert.deepEqual(errors,[]);
    assert.deepEqual(net,[]);
    console.log(`${width}×${height}: map=${Math.round(left.width)}×${Math.round(left.height)} rail=${Math.round(right.width)}×${Math.round(right.height)};`, "archive/wallet/stats overflow clear");
    await context.close();
  }
} finally { await browser.close(); }
