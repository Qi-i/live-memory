import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const shareStudio = await readFile(new URL("../src/shareStudio.tsx", import.meta.url), "utf8");
const shareCss = await readFile(new URL("../src/shareStudio.css", import.meta.url), "utf8");
const archive = await readFile(new URL("../src/archive.tsx", import.meta.url), "utf8");
const amap = await readFile(new URL("../src/amap.ts", import.meta.url), "utf8");
const cityCoordinates = await readFile(new URL("../src/cityCoordinates.ts", import.meta.url), "utf8");
const settings = await readFile(new URL("../src/settingsPage.tsx", import.meta.url), "utf8");
const supabase = await readFile(new URL("../src/supabase.ts", import.meta.url), "utf8");

assert.match(shareStudio, /adaptive-landscape/);
assert.match(shareStudio, /adaptive-portrait/);
assert.match(shareStudio, /智能横版/);
assert.match(shareStudio, /智能竖版/);
for (const label of ["横版 4:3", "横版 16:9", "竖版 3:4", "竖版 9:16"]) assert.match(shareStudio, new RegExp(label));
assert.match(shareStudio, /function getAdaptiveCanvasSpec/);
assert.match(shareStudio, /function contentResolutionScale/);
assert.match(shareStudio, /function buildWallFillSlots/);
assert.match(shareStudio, /SHARE_POSTER_MAX_FRAME_ASPECT\s*=\s*0\.86/);
assert.match(shareStudio, /function fitPosterRowRatios/);
assert.match(shareStudio, /preloadPrimaryRecordMedia\(selectedRecords\)/);
assert.match(shareStudio, /is-poster-preserved/);
assert.match(shareStudio, /partitionByAspect/);
assert.match(shareStudio, /function buildFilledGridRects/);
assert.match(shareStudio, /function orderMagazineRecords/);
assert.match(shareStudio, /function buildWeightedMosaic/);
assert.match(shareStudio, /function assignMagazineRectsByAspect/);
assert.match(shareStudio, /rectRatio \/ posterRatio/);
assert.match(shareStudio, /featuredIds/);
assert.match(shareStudio, /function ShareAmapMap/);
assert.match(shareStudio, /shareCityFingerprint/);
assert.match(shareStudio, /shareCityPlan/);
assert.match(shareStudio, /resolveUnknownShareCities/);
assert.match(cityCoordinates, /AMap\.Geocoder/);
assert.match(shareStudio, /SHARE_CHINA_MAP_CENTER/);
assert.match(shareStudio, /SHARE_CHINA_BOUNDS/);
assert.match(shareStudio, /function chinaViewportZoom/);
assert.match(shareStudio, /zoom:\s*chinaViewportZoom\(host\)/);
assert.match(shareStudio, /zoomEnable:\s*false/);
assert.match(shareStudio, /dragEnable:\s*false/);
assert.match(shareStudio, /scrollWheel:\s*false/);
assert.match(shareStudio, /doubleClickZoom:\s*false/);
assert.match(shareStudio, /resizeEnable:\s*false/);
assert.match(cityCoordinates, /lookup\(geocoder,city\.label,signal\)/);
assert.doesNotMatch(shareStudio, /map\.setFitView/);
assert.match(shareStudio, /const configured = Boolean\(mapSettings\.amapKey\.trim\(\)\)/);
assert.doesNotMatch(shareStudio, /mapSettings\.provider !== "amap"/);
assert.doesNotMatch(shareStudio, /cities\.values\(\)\)\.slice\(/);
assert.match(amap, /plugin\?:/);
assert.match(amap, /Geocoder\?:/);
assert.match(archive, /mapSettings=\{settings\.map\}/);
assert.match(supabase, /amap_key:\s*settings\.map\.amapKey/);
assert.match(supabase, /amapSecurityCode:\s*settings\.map\.amapSecurityCode/);
assert.match(supabase, /amapKey:\s*mapPreferences\.amapKey\s*\|\|\s*profile\.amapKey/);
assert.doesNotMatch(shareStudio, /cityCoordinateFallbacks|function cityCoordinate|非地图示意/);
assert.doesNotMatch(shareCss, /share-coordinate-field|share-city-bands/);
assert.match(shareCss, /share-amap-panel/);
assert.match(shareCss, /--ticket-title-size/);
assert.match(shareCss, /share-control-compact-grid/);
assert.match(shareCss, /object-fit:\s*cover/);
assert.match(shareCss, /share-poster-foreground[^}]*transform:\s*scale\(1\.025\)/s);
assert.match(shareCss, /share-poster-frame\.is-preserved[\s\S]*object-fit:\s*contain/s);
assert.match(shareCss, /share-poster-backdrop/);
assert.match(settings, /离线城市摘要（无需 API）/);
assert.match(settings, /draft\.map\.provider==="amap"&&<span>城市分享图复用账号中的高德 Key。<\/span>/, "Explain inherited map keys only when the relevant provider is selected");
assert.match(settings, /lbs\.amap\.com/);
assert.match(settings, /地图 API 获取说明|获取高德 Key/);

assert.match(shareStudio,/experience==="v3" && !allowMissingPosters/);
assert.match(shareStudio,/await loadMediaImage\(asset\)/,
  "PNG must check actual canvas-safe decoded media instead of trusting URL references");
assert.match(shareStudio,/有 \${unavailable} 张海报无法取得可导出的原图/);
assert.match(shareStudio,/checked=\{allowMissingPosters\}/);
assert.match(shareStudio,/允许海报占位色块/);
const v3ShareCss=await readFile(new URL("../src/ui/real/v3ShareStudio.css",import.meta.url),"utf8");
assert.match(v3ShareCss,/\.share-v3-allow-missing/);
// Use actual shared city resolution with a deterministic geocoder.
const compiled = ts.transpileModule(cityCoordinates, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { cityCenter, collectShareCities, shareCityPlan, resolveUnknownShareCities } = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
let active = 0, peak = 0;
const requests = [];
class MockGeocoder {
  getLocation(query, callback) {
    requests.push(query);
    peak = Math.max(peak, ++active);
    setTimeout(() => {
      active--;
      if (query === "示例甲市") callback("complete",{ info:"OK",geocodes:[{location:[120,30]}] });
      else callback(query === "示例乙" ? "error" : "no_data",undefined);
    }, 2);
  }
}
const fixture = [
  { city: "北京", date: "2026-01-01" },
  { city: "北京市", date: "2026-02-01", coordinates: { lng: 116.4, lat: 39.9 } },
  { city: "深圳", date: "2026-03-01", coordinates: { lng: 181, lat: 22 } },
  { city: "杭州", date: "2026-04-01", coordinates: { lng: NaN, lat: 30 } },
  { city: "南京市", date: "2026-05-01" },
  { city: "示例甲", date: "2026-06-01" },
  { city: "示例乙", date: "2026-07-01" },
  { city: "示例丙市", date: "2026-08-01" },
];
fixture[1].coordinates = { lng:116.5,lat:39.8 };
const sdk = { Geocoder: MockGeocoder };
const {known,pending}=shareCityPlan(sdk,collectShareCities(fixture));
assert.deepEqual(known.find(point => point.title === "北京"), { key:"北京",title:"北京",date:"2026-01-01",position:[116.5,39.8] });
assert.deepEqual(known.map(p=>p.position),[[116.5,39.8],[114.06,22.54],[120.16,30.27],[118.8,32.06]]);
assert.deepEqual(cityCenter("北京市"),[116.4,39.9]);
assert.equal(cityCenter("__proto__"),undefined);
assert.equal(requests.length,0, "Known city centers need no online geocoder");
const result=await resolveUnknownShareCities(sdk,pending,new AbortController().signal);
assert.deepEqual(result,{ points:[{key:"示例甲",title:"示例甲",date:"2026-06-01",position:[120,30]}],unmatched:1,unavailable:1 });
assert.equal(peak, 2);
assert.deepEqual(requests, ["示例甲","示例乙","示例甲市","示例丙市"]);
assert.equal(shareCityPlan(sdk,collectShareCities(fixture)).known.length,5,"successful geocodes are cached for the current SDK");
assert.equal(shareCityPlan({},collectShareCities(fixture)).known.length,4,"provider cache is scoped to its SDK");
assert.deepEqual(await resolveUnknownShareCities({},pending,new AbortController().signal),{ points:[],unmatched:0,unavailable:3 });
const controller=new AbortController();
const blocked=resolveUnknownShareCities({plugin(){}},pending,controller.signal);
controller.abort();
assert.deepEqual(await blocked,{points:[],unmatched:0,unavailable:3});
assert.match(shareStudio, /城市定位服务暂不可用/);
assert.match(shareStudio, /未匹配到这些城市/);
console.log("Share layout engine contracts passed: ratio-preserving canvases, edge-filled walls, readable tickets, artist-aware magazine mosaics, and a fixed nationwide AMap extent across aspect ratios.");
