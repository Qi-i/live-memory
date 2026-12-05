import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import ts from "typescript";

// Run the production media cache module against a synthetic CacheStorage.
// Do not spin up a real browser or read any user's local media.
const source=(await readFile(new URL("../src/mediaCache.ts",import.meta.url),"utf8"))
  .replaceAll("import.meta.env.BASE_URL",JSON.stringify("/live-memory/"));
const js=ts.transpileModule(source,{compilerOptions:{
  module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
}}).outputText;
const cacheByName=new Map();
let switchScopeDuringOpen=false;
globalThis.caches={
  async open(name){
    if(!cacheByName.has(name))cacheByName.set(name,new Map());
    if(switchScopeDuringOpen){
      switchScopeDuringOpen=false;
      cache.setMediaCacheScope("account-switched");
    }
    const storage=cacheByName.get(name);
    return {
      async match(request){return storage.get(request.url)?.clone()},
      async put(request,response){storage.set(request.url,response.clone());},
    };
  },
  async delete(name){return cacheByName.delete(name)},
  async keys(){return [...cacheByName.keys()]},
};
const cache={};
new Function("exports","require",js)(cache,name=>{
  if(name==="react")return {useEffect:()=>{},useState:()=>{}};
  throw Error("Unexpected production cache dependency: "+name);
});
cache.setMediaCacheScope("account-A");
const bytes=Buffer.from("SYNTHETIC PRIVATE TICKET BYTES, NEVER REAL USER DATA");
const checksum=createHash("sha256").update(bytes).digest("hex");
const recordHash="1".repeat(64),assetHash="2".repeat(64);
const record={id:"s1",recordId:"r1",kind:"ticket",mimeType:"image/png",
  storagePath:`opaque-owner/v3/${recordHash}/${assetHash}/${checksum}.png`,
  src:"https://signed.example.test/one-hour-token"};
const blob=new Blob([bytes],{type:"image/png"});
await cache.persistVerifiedOfflineMedia(record,blob);
assert.equal(await cache.hasVerifiedOfflineMedia(record),true,
  "A verified offline cache hit must avoid another signed URL download");
const saved=[...cacheByName.values()].flatMap(m=>[...m.values()]);
assert.equal(saved.length,1);
assert.ok(Buffer.from(await saved[0].arrayBuffer()).equals(bytes),
  "The CacheStorage entry must contain actual original ticket bytes");

const before=saved.length;
await assert.rejects(cache.persistVerifiedOfflineMedia({
  ...record,storagePath:record.storagePath.replace(checksum,"a".repeat(64)),
},blob),/V3_OFFLINE_MEDIA_SHA256_MISMATCH/);
await assert.rejects(cache.persistVerifiedOfflineMedia({
  ...record,storagePath:"unverifiable-owner/v3/without-hash.png",
},blob),/V3_OFFLINE_MEDIA_INVALID_PATH/);
await assert.rejects(cache.persistVerifiedOfflineMedia(record,new Blob(["<html>bad</html>"],{type:"text/html"})),
  /V3_OFFLINE_MEDIA_INVALID/);
assert.equal([...cacheByName.values()].flatMap(m=>[...m.values()]).length,before,
  "Corrupt or nonimage data must not enter CacheStorage");

cache.setMediaCacheScope("account-A");
assert.equal(await cache.hasVerifiedOfflineMedia({
  ...record, storagePath:record.storagePath.replace(checksum,"b".repeat(64)),
}),false,"Unverified content-addressed paths must not be accepted from the cache");
switchScopeDuringOpen=true;
await assert.rejects(cache.persistVerifiedOfflineMedia({
  ...record,storagePath:record.storagePath,
},blob),/V3_OFFLINE_ACCOUNT_CHANGED/);
assert.equal([...cacheByName.values()].flatMap(m=>[...m.values()]).length,1,
  "A midflight account switch must not commit the stale download to any cache");
assert.equal(await cache.hasVerifiedOfflineMedia(record),false,
  "A new account cannot read the old account's cached poster");
await cache.persistVerifiedOfflineMedia(record,blob);
assert.equal(await cache.hasVerifiedOfflineMedia(record),true);
assert.equal(cacheByName.size,2,
  "A new account has its own isolated offline cache, never the first account's files");

// First visual paint must not spend the entire preload limit on the earliest
// concert's ticket and seat-map bytes while other poster cards remain blank.
const firstPoster={id:"p1",kind:"poster",storagePath:"r1/poster",src:"https://example.test/p1"};
const firstTicket={id:"t1",kind:"ticket",storagePath:"r1/ticket",src:"https://example.test/t1"};
const secondPoster={id:"p2",kind:"poster",storagePath:"r2/poster",src:"https://example.test/p2"};
const secondSeat={id:"s2",kind:"seatMap",storagePath:"r2/seat",src:"https://example.test/s2"};
const preloadRecords=[
  {media:[firstTicket,firstPoster]},
  {media:[secondSeat,secondPoster]},
];
assert.deepEqual(cache.planMediaPreload(preloadRecords,2).map(asset=>asset.id),["p1","p2"],
  "Both visible poster cards must load before private ticket/seat attachments");
assert.deepEqual(cache.planMediaPreload(preloadRecords,3).map(asset=>asset.id),["p1","p2","t1"],
  "Unused preload capacity may fetch other media without starving posters");
assert.deepEqual(cache.planMediaPreload(preloadRecords,0),[],
  "Disabled preload budget never touches the network");

assert.match(source,/await persistVerifiedOfflineMedia\(asset, blob\)/,
  "Network and inline V3 originals must pass SHA-256 verification");

const earlierFetch=globalThis.fetch;
try {
  const targetBytes=Buffer.from("SYNTHETIC NETWORK ORIGINAL WITH INTACT BYTES");
  const targetDigest=createHash("sha256").update(targetBytes).digest("hex");
  const remoteAsset={...record,id:"r2",recordId:"r2",
    storagePath:record.storagePath.replace(checksum,targetDigest),
    src:"https://signed.example.test/private-image"};
  globalThis.fetch=async()=>new Response(new Blob([Buffer.from("CORRUPT")],
    {type:"image/png"}));
  assert.equal(await cache.resolveMediaSource(remoteAsset),"",
    "Wrong-digest bytes must never be rendered through the raw signed URL");
  assert.equal(await cache.hasVerifiedOfflineMedia(remoteAsset),false,
    "A downloaded body with the wrong SHA-256 cannot enter the verified V3 cache");
  globalThis.fetch=async()=>new Response(new Blob([targetBytes],
    {type:"image/png"}));
  await cache.resolveMediaSource(remoteAsset);
  assert.equal(await cache.hasVerifiedOfflineMedia(remoteAsset),true,
    "A verified network original is retained after its content hash matches");
}finally{
  globalThis.fetch=earlierFetch;
}

// An offline-only miss and a simultaneous normal view share the cache
// read, but only the normal view may start a network request.
cache.setMediaCacheScope("simultaneous-view-fixture");
let networkCount=0;
const originalFetch=globalThis.fetch;
try{
  const publicPoster={id:"synthetic-public",kind:"poster",src:"https://example.test/synthetic-poster.png"};
  globalThis.fetch=async()=>{networkCount++;return new Response(new Blob(["synthetic"],{type:"image/png"}))};
  const offline=cache.resolveMediaSource(publicPoster,false);
  const online=cache.resolveMediaSource(publicPoster,true);
  assert.equal(await offline,"");
  const url=await online;
  assert.ok(url.startsWith("blob:"));
  assert.equal(await cache.resolveMediaSource(publicPoster,true),url);
  assert.equal(networkCount,1,"Map and archive/share views must reuse the same resolved source");
}finally{globalThis.fetch=originalFetch;}

// A corrupt persistent V3 entry must not render even before explicit
// offline reconciliation has run. Preserve the old cache for recovery.
cache.setMediaCacheScope("corrupt-persisted-fixture");
await cache.persistVerifiedOfflineMedia(record,blob);
const fixtureStore=[...cacheByName.values()].at(-1);
const fixtureKey=[...fixtureStore.keys()][0];
fixtureStore.set(fixtureKey,new Response(new Blob(["tampered"],{type:"image/png"})));
assert.equal(await cache.resolveMediaSource({...record,src:""},false),"");
assert.equal(await cache.hasVerifiedOfflineMedia(record),false,"An old verification flag must not bless overwritten bytes");

// Explicit logout of account A must preserve device/other account files,
// even if the active scope has already changed by the time cleanup begins.
cache.setMediaCacheScope("logout-owner");
await cache.persistVerifiedOfflineMedia(record,blob);
cache.setMediaCacheScope("device-local-test");
await cache.persistVerifiedOfflineMedia(record,blob);
await cache.clearPersistentMediaCache("logout-owner");
assert.equal(await cache.hasVerifiedOfflineMedia(record),true);
cache.setMediaCacheScope("logout-owner");
assert.equal(await cache.hasVerifiedOfflineMedia(record),false);

console.log("V3 offline bytes cache passed: original bytes, SHA-256, bad MIME/path, account-switch fence");

function legacyHash(value){let h=2166136261;for(let i=0;i<value.length;i++){h^=value.charCodeAt(i);h=Math.imul(h,16777619)}return (h>>>0).toString(36)}
const [collisionA,collisionB]=["fixture-19ew6bt-grm","fixture-4879y1-2ovm"];
assert.equal(legacyHash(collisionA),legacyHash(collisionB),"fixture must collide in the old FNV key");
const oldName="live-memory-media-v3-"+legacyHash(collisionA);
const oldCache=new Map();
const oldKey="https://local.invalid/live-memory/__media-cache__/"+legacyHash("storage:"+record.storagePath);
oldCache.set(oldKey,new Response(blob));
const legacyV2={...record,storagePath:"legacy/synthetic.jpg",src:""};
oldCache.set("https://local.invalid/live-memory/__media-cache__/"+legacyHash("storage:"+legacyV2.storagePath),new Response(blob));
cacheByName.set(oldName,oldCache);
cache.setMediaCacheScope(collisionA);
assert.equal(await cache.resolveMediaSource(legacyV2,false),"","unverified legacy cache must not cross a colliding owner");
assert.equal(await cache.hasVerifiedOfflineMedia(record),true,"verified original can be recovered from old cache");
cache.setMediaCacheScope(collisionB);
const different={...record,storagePath:"legacy/new.png"};
await cache.persistVerifiedOfflineMedia(different,blob);
cache.setMediaCacheScope(collisionA);
assert.equal(await cache.hasVerifiedOfflineMedia(different),false,"new account hashes must not collide");
assert.ok(cacheByName.has(oldName),"legacy bytes are retained for recovery");
console.log("SHA-256 cache identities and verified legacy migration passed.");

// A synthetic decoder lets us test pixel-budget eviction and single-flight
// independently of a browser's own native image cache.
cache.setMediaCacheScope("decode-budget-fixture");
let decodeCount=0,active=0,peak=0;
const priorImage=globalThis.Image;
globalThis.Image=class {
  naturalWidth=3000;naturalHeight=2000;
  set src(value){if(!value)return;decodeCount++;active++;peak=Math.max(peak,active);queueMicrotask(()=>{active--;this.onload?.()})}
  async decode(){}
};
try{
 const images=Array.from({length:12},(_,i)=>({id:"decode-"+i,kind:"poster",src:"data:image/png;base64,AA=="}));
 await Promise.all([...images.map(a=>cache.loadMediaImage(a)),cache.loadMediaImage(images[0])]);
 assert.equal(decodeCount,12);assert.ok(peak<=4);
 const count=decodeCount;
 assert.deepEqual(await cache.measureMediaImage(images[0]),{width:3000,height:2000});
 assert.equal(decodeCount,count,"evicted bitmap dimensions remain reusable");
 await cache.loadMediaImage(images[0]);assert.equal(decodeCount,count+1,"pixel budget must evict old decoded bitmaps");
 await cache.loadMediaImage(images[0]);assert.equal(decodeCount,count+1);
 cache.setMediaCacheScope("decode-budget-other");
 await cache.measureMediaImage(images[0]);assert.equal(decodeCount,count+2,"dimensions must be account scoped");
}finally{globalThis.Image=priorImage}
console.log("Decoded image pixel budget, bounded concurrency and metadata reuse passed.");

// Switching owners while the first preload worker is awaiting network must
// cancel the entire old batch, not just that single cache write.
for(const preload of [cache.preloadRecordMedia,cache.preloadPrimaryRecordMedia]){
 cache.setMediaCacheScope('old-preload-owner');
 const current=cache.captureMediaCacheScope();
 const originalFetch=globalThis.fetch;let calls=0;
 const batch=Array.from({length:12},(_,i)=>({id:'record-'+i,media:[{id:'poster-'+i,kind:'poster',src:'https://example.test/old-'+i+'.png',storagePath:'old-owner/poster-'+i+'.png'}]}));
 try{
  globalThis.fetch=async()=>{calls++;cache.setMediaCacheScope('new-preload-owner');return new Response(new Blob(['synthetic'],{type:'image/png'}))};
  await preload(batch,preload===cache.preloadRecordMedia?12:1);
  assert.equal(current(),false);assert.equal(calls,1,'no old assets should start network requests in new owner scope');
  const before=calls;
  assert.equal(await cache.resolveMediaSource(batch[11].media[0],false),'');assert.equal(calls,before);
 }finally{globalThis.fetch=originalFetch}
}
console.log('Multi-record preload owner-switch cancellation passed.');

// Large viewport bursts share one network budget. The promise slots are
// held until each fetch completes, not merely until it is dispatched.
cache.setMediaCacheScope('bounded-source-batch');
{
 const oldFetch=globalThis.fetch;let active=0,peak=0,calls=0;
 try{
  globalThis.fetch=async()=>{calls++;active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,2));active--;return new Response(new Blob(['fixture'],{type:'image/png'}))};
  const assets=Array.from({length:30},(_,i)=>({id:'source-'+i,kind:'poster',src:'https://example.test/source-'+i,storagePath:'fixture/source-'+i}));
  const result=await Promise.all(assets.map(a=>cache.resolveMediaSource(a)));
  assert.equal(calls,30);assert.ok(peak<=6);assert.ok(result.every(src=>src.startsWith('blob:')));
 }finally{globalThis.fetch=oldFetch}
}
console.log('Bounded source requests and account-aware cancellation passed.');

 // Saturate the network budget, then request a poster already stored on disk.
 // A local cache hit must finish even while every remote slot is occupied.
cache.setMediaCacheScope("cache-priority-fixture");
{
  const oldFetch=globalThis.fetch;
  const warm={...record,id:"warm-poster"};
  await cache.persistVerifiedOfflineMedia(warm,blob);
  let releaseNetwork;
  const gate=new Promise(resolve=>{releaseNetwork=resolve});
  let sixStarted;
  const started=new Promise(resolve=>{sixStarted=resolve});
  let calls=0;
  const pending=[];
  try{
    globalThis.fetch=async()=>{
      if(++calls===6)sixStarted();
      await gate;
      return new Response(new Blob(["cold"],{type:"image/png"}));
    };
    for(let i=0;i<6;i++)pending.push(cache.resolveMediaSource({id:"cold-"+i,kind:"poster",src:"https://example.test/cold-"+i,storagePath:"priority/cold-"+i}));
    await started;
    let timeout;
    try{
      const result=await Promise.race([
        cache.resolveMediaSource(warm),
        new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error("disk hit blocked behind remote downloads")),1500)}),
      ]);
      assert.ok(result.startsWith("blob:"));
      assert.equal(calls,6,"warm poster must not start another download");
      assert.equal(cache.peekResolvedMediaSource(warm),result);
    }finally{clearTimeout(timeout)}
  }finally{
    releaseNetwork();
    await Promise.allSettled(pending);
    globalThis.fetch=oldFetch;
  }
}
console.log("Disk cache reads remain responsive under saturated network requests.");
