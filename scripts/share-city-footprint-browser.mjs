import assert from "node:assert/strict";
import { chromium } from "playwright";

// Run against the local Live Memory Vite preview only; never the user's archive.
const origin = process.env.SHARE_CITY_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
const examples = {
  known: [" 北京市 ", "北京", "南京"],
  mixed: ["北京", "示例甲", "示例乙"],
  unmatched: ["示例甲"],
  unavailable: ["示例乙"],
  provider: ["南京", "示例丙"],
  venue: ["南京"],
};
try {
  for (const [scenario, cities] of Object.entries(examples)) {
    const page = await browser.newPage({viewport:{width:1440,height:980}});
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
    await page.route("**/live-memory/test-city-footprint.html",route=>route.fulfill({
      contentType:"text/html; charset=utf-8", body:`<!doctype html><div id="app"></div><script type="module">
      import React from "/live-memory/node_modules/.vite/deps/react.js";
      import ReactDOM from "/live-memory/node_modules/.vite/deps/react-dom_client.js";
      import {ShareStudio} from "/live-memory/src/shareStudio.tsx";
      import {blankRecord} from "/live-memory/src/seeds.ts";
      const cities = ${JSON.stringify(cities)};
      window.fixture = { calls:[], markers:[], routes:[] };
      class Geocoder {
        getLocation(query, cb) {
          window.fixture.calls.push(query);
          setTimeout(()=>query.startsWith("示例甲") ? cb("no_data", "NO_DATA")
            : query === "示例丙" ? cb("complete",{info:"OK",geocodes:[{location:{getLng:()=>112.1,getLat:()=>25.2}}]})
            : cb("error", "USERKEY_PLAT_NOMATCH"), 80);
        }
      }
      window.AMap = {
        Map: class { add(items) { for (const item of [items].flat()) {
          if (item.path) window.fixture.routes.push(item.path);
          else window.fixture.markers.push([item.title,item.position]);
        }} destroy() {} },
        Marker: class { constructor(opts) { Object.assign(this,opts); } },
        Polyline: class { constructor(opts) { Object.assign(this,opts); } },
        Geocoder,
      };
      const records = cities.map((city,i)=>({
        ...blankRecord(), id: "city-fixture-"+i, title:"Concert "+i, city,
        date:"2026-08-0"+(i+1), status:"已看",
        ...(${JSON.stringify(scenario)}==="venue"?{coordinates:{lng:118.71,lat:32.12}}:{}),
      }));
      ReactDOM.createRoot(document.getElementById("app")).render(React.createElement(ShareStudio,{
        experience:"v3", records, format:"landscape-4-3",setFormat:()=>{},onClose:()=>{},
        mapSettings:{provider:"amap",amapKey:"fixture-only",amapSecurityCode:""},onOpenMapSettings:()=>{},
      }));</script>`,
    }));
    await page.goto(origin+"/live-memory/test-city-footprint.html");
    await page.getByRole("button",{name:/城市足迹|城市路线/}).first().click({timeout:12000});
    const panel=page.locator(".share-amap-panel");
    if (scenario === "known") {
      await panel.getByText("2 个城市",{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture),{
        calls:[], markers:[["南京",[118.8,32.06]],["北京市",[116.4,39.9]]],
        routes:[[[116.4,39.9],[118.8,32.06]]],
      });
    }
    if (scenario === "mixed") {
      await panel.getByText("1 个城市 · 1 个未匹配 · 1 个暂未定位",{exact:true}).waitFor();
      const proof=await page.evaluate(()=>window.fixture);
      assert.deepEqual(new Set(proof.calls),new Set(["示例甲","示例乙","示例甲市"]));
      assert.equal(proof.calls.length,3);
      assert.deepEqual(proof.markers,[["北京",[116.4,39.9]]]);
      assert.deepEqual(proof.routes,[]);
    }
    if (scenario === "unmatched") await panel.getByText("未匹配到这些城市",{exact:true}).waitFor();
    if (scenario === "unavailable") await panel.getByText("城市定位服务暂不可用",{exact:true}).waitFor();
    if (scenario === "provider") {
      await panel.getByText("2 个城市",{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture),{
        calls:["示例丙"], markers:[["南京",[118.8,32.06]],["示例丙",[112.1,25.2]]],
        routes:[[[118.8,32.06],[112.1,25.2]]],
      });
    }
    if (scenario === "venue") {
      await panel.getByText("1 个城市",{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture),{
        calls:[],markers:[["南京",[118.71,32.12]]],routes:[],
      });
    }
    await page.close();
  }
  console.log("Share studio city footprint: known cities avoid the API, saved coordinates win, partial maps survive, unavailable and unmatched differ.");
} finally { await browser.close(); }
