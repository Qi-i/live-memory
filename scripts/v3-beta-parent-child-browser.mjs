// Real built V2 and V3 served together on a disposable local origin.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { chromium } from "playwright";

const [parentArg, childArg] = process.argv.slice(2);
assert.ok(parentArg && childArg, "Provide V2 dist and Pages-subpath V3 beta dist");
const parent = resolve(parentArg), child = resolve(childArg);
const prefix = "/live-memory/", beta = prefix + "v3-beta/", preview = prefix + "v3-preview/";
const parentHtml = await readFile(resolve(parent,"index.html"),"utf8");
const childHtml = await readFile(resolve(child,"index.html"),"utf8");
assert.match(parentHtml, /\/live-memory\/assets\//);
assert.match(childHtml, /\/live-memory\/v3-beta\/assets\//);
assert.doesNotMatch(childHtml, /src="\/live-memory\/assets\//);
await stat(resolve(parent,"sw.js"));
await stat(resolve(child,"beta-sw.js"));
const types = {".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",
  ".css":"text/css",".svg":"image/svg+xml",".json":"application/json",
  ".webmanifest":"application/manifest+json",".png":"image/png",".woff2":"font/woff2"};
const server = createServer(async (req,res) => {
  try {
    const url = new URL(req.url,"http://localhost");
    if ([prefix,beta,preview].some(p=>url.pathname===p.slice(0,-1))) {
      res.writeHead(308,{Location:url.pathname+"/"+url.search});res.end();return;
    }
    // The preview fixture tests parent routing only, not the preview application.
    if (url.pathname === preview) {
      res.writeHead(200,{"Content-Type":"text/html","Cache-Control":"no-store"});
      res.end("<!doctype html><h1>Preview isolation probe</h1>");return;
    }
    if (!url.pathname.startsWith(prefix)) {res.writeHead(404);res.end();return;}
    const isChild = url.pathname.startsWith(beta);
    const base = isChild ? child : parent;
    const relative = decodeURIComponent(url.pathname.slice((isChild?beta:prefix).length));
    const file = resolve(base,relative || "index.html");
    if (!file.startsWith(base+sep)) {res.writeHead(403);res.end();return;}
    const body = await readFile(file);
    res.writeHead(200,{"Content-Type":types[extname(file)] || "application/octet-stream",
      "Cache-Control":"no-store"});
    res.end(body);
  } catch {res.writeHead(404);res.end();}
});
await new Promise((resolve,reject)=>{
  server.once("error",reject);server.listen(0,"127.0.0.1",resolve);
});
const origin="http://127.0.0.1:"+server.address().port;
const root=origin+prefix, childUrl=origin+beta;
let browser;
try {
  browser=await chromium.launch({headless:true,...(process.env.V3_BROWSER_EXECUTABLE?
    {executablePath:process.env.V3_BROWSER_EXECUTABLE}:{})});
  const context=await browser.newContext({serviceWorkers:"allow"});
  await context.addInitScript(()=>localStorage.setItem("live-memory-device-only-v1","1"));
  // Device-only fixtures; never call a real account service.
  await context.route("**/*",route=>new URL(route.request().url()).origin===origin?
    route.continue():route.abort());
  const page=await context.newPage();
  const controlled=script=>page.waitForFunction(url=>navigator.serviceWorker.controller?.scriptURL===url,
    script,{timeout:20000});
  const navigate=async url=>{
    const response=await page.goto(url,{waitUntil:"load",timeout:20000});
    assert.equal(response?.status(),200,url);return response;
  };
  const offlineReject=async url=>{
    await assert.rejects(page.goto(url,{waitUntil:"load",timeout:10000}),
      /net::ERR_(INTERNET_DISCONNECTED|FAILED)/,url+" must not serve the V2 shell offline");
  };
  const cacheAudit=async()=>{
    const info=await page.evaluate(async()=>{
      const names=await caches.keys();
      const entries=await Promise.all(names.filter(n=>n.startsWith("live-memory-v")).map(async n=>
        (await (await caches.open(n)).keys()).map(r=>r.url)));
      const regs=(await navigator.serviceWorker.getRegistrations()).map(r=>({scope:r.scope,script:r.active?.scriptURL}));
      return {names,entries:entries.flat(),regs};
    });
    assert.ok(info.entries.some(url=>url===root || url===root+"index.html"),"V2 shell should remain cached");
    assert.ok(!info.entries.some(url=>[beta,preview].some(p=>{
      const pathname=new URL(url).pathname;
      return pathname===p.slice(0,-1)||pathname.startsWith(p);
    })),"V3 paths must not enter V2 caches");
    return info;
  };

  await navigate(root);
  await controlled(root+"sw.js");
  await page.reload({waitUntil:"load"});
  await page.locator("#root > *").first().waitFor({timeout:15000});
  assert.equal(await page.locator('[data-ui-system="v3"]').count(),0,"root must be the classic build");
  const before=await cacheAudit();
  assert.equal(before.regs.length,1,"first visit starts with only the parent worker");
  await context.setOffline(true);
  for(const url of [childUrl.slice(0,-1),childUrl,origin+preview.slice(0,-1),origin+preview])
    await offlineReject(url+"?first-offline=1");
  await context.setOffline(false);
  await navigate(root);
  await controlled(root+"sw.js");

  // First online visit through the already-active parent, including redirect.
  await navigate(childUrl.slice(0,-1));
  await controlled(childUrl+"beta-sw.js");
  await page.locator('[data-ui-system="v3"]').waitFor({state:"visible",timeout:20000});
  await page.reload({waitUntil:"load"});
  await controlled(childUrl+"beta-sw.js");
  await page.locator('[data-ui-system="v3"]').waitFor({state:"visible",timeout:20000});
  const both=await cacheAudit();
  assert.deepEqual(both.regs.map(r=>r.scope).sort(),[root,childUrl].sort());
  assert.ok(both.regs.some(r=>r.scope===root&&r.script===root+"sw.js"));
  assert.ok(both.regs.some(r=>r.scope===childUrl&&r.script===childUrl+"beta-sw.js"));

  await context.setOffline(true);
  await offlineReject(childUrl+"?child-offline=1");
  const recovered=await navigate(root+"?parent-offline=1");
  assert.ok(recovered.fromServiceWorker(),"offline root must recover through parent worker");
  await context.setOffline(false);
  await navigate(root);
  await controlled(root+"sw.js");
  await navigate(childUrl);
  await controlled(childUrl+"beta-sw.js");
  await page.locator('[data-ui-system="v3"]').waitFor({state:"visible",timeout:20000});
  await navigate(origin+preview.slice(0,-1));
  assert.equal(await page.locator("h1").textContent(),"Preview isolation probe");
  await cacheAudit();
  await context.close();
  console.log("PASS actual V2/V3 builds: parent first visit, child claim, reload, offline isolation, V2 recovery and V3 reconnect");
} finally {
  if(browser) await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
