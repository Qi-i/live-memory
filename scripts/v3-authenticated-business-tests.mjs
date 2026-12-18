import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
const content = await readFile(new URL("../src/core/application/describeRealArchive.ts",import.meta.url),"utf8");
const js = ts.transpileModule(content,{compilerOptions:{
  target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,
}}).outputText;
const domainSource=await readFile(new URL("../src/domain.ts",import.meta.url),"utf8");
const start=domainSource.indexOf("export function effectiveStatus(");
const end=domainSource.indexOf("\nexport function ",start+10);
assert.ok(start>=0 && end>start);
const domainJS=ts.transpileModule(domainSource.slice(start,end),{compilerOptions:{
  target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,
}}).outputText;
const domainExports={};
new Function("exports",domainJS)(domainExports);
const exports={};
new Function("exports","require",js)(exports,name=>{
  if(name==="../../domain")return domainExports;
  throw new Error("Unexpected V3 archive dependency: "+name);
});
const mk = (i, opts={})=>({
  id:"record-"+i, title:"Long personal concert title ".repeat(i%5+1),
  city:"City-"+String(i%20), venue:"Venue-"+i,
  date:"2026-"+String((i%12)+1).padStart(2,"0")+"-01",
  artists:["Artist "+(i%4)], tags:["Tag"+i],
  status:i%2===0?"watched":"planned",
  recordState:"normal", media:[{id:"media-"+i,kind:"poster",src:"data:image/png;base64,AA=="}],
  ...opts,
});
assert.deepEqual(exports.describeRealArchive([]), {
  records:[],watchedCount:0,cities:[],years:[],mediaCount:0,
});
const many=Array.from({length:200},(_,i)=>mk(i));
many[0].deletedAt="2026-11-08T00:00:00Z";
many[2].recordState="cancelled";
many[4].recordState="refunded";
const frozenNow=new Date("2026-01-01T00:00:00");
const model=exports.describeRealArchive(many,"",frozenNow);
assert.equal(model.records.length,199);
assert.equal(model.mediaCount,199);
assert.equal(model.watchedCount,97);
assert.equal(model.cities.length,20);
assert.equal(model.years.length,1);
assert.equal(new Set(model.records.map(row=>row.id)).size,199);
assert.equal(model.records.some(row=>row.deletedAt),false);
assert.ok(model.records.every((row,i,items)=>i===0 || items[i-1].date>=row.date));
const filtered=exports.describeRealArchive(many,"ARTIST 3",frozenNow);
assert.equal(filtered.records.length,50);
assert.equal(exports.describeRealArchive(many,"unlikely-string",frozenNow).records.length,0);
const accented=exports.describeRealArchive([mk(900,{title:"深深的巡回演唱会"})],"巡回",frozenNow);
assert.equal(accented.records.length,1);
const special=exports.describeRealArchive([
  mk(300,{city:"",media:[],status:"planned"}),mk(301,{city:"北京",title:"A".repeat(800)}),
  mk(302,{city:"北京",status:"watched",recordState:"cancelled"}),
],"",frozenNow);
assert.equal(special.cities.length,1);
assert.equal(special.cities[0].total,2);
assert.equal(special.mediaCount,2);
assert.equal(special.watchedCount,0);
const autoCompleted=exports.describeRealArchive([
  mk(1000,{status:"planned",date:"2026-01-01"}),
  mk(1001,{status:"planned",date:"2099-01-01"}),
],"",new Date("2026-02-01T12:00:00"));
assert.equal(autoCompleted.watchedCount,1,"Use the same effective watched status as V2");
assert.equal(many[0].deletedAt,"2026-11-08T00:00:00Z","Read model cannot mutate its input");

const component=await readFile(new URL("../src/ui/real/V3RealWorkspace.tsx",import.meta.url),"utf8");
const main=await readFile(new URL("../src/main.tsx",import.meta.url),"utf8");
const styles=await readFile(new URL("../src/ui/real/realWorkspace.css",import.meta.url),"utf8");
assert.match(main,/VITE_V3_REAL_WORKSPACE === "1"/);
assert.match(main,/URLSearchParams\(window\.location\.search\)\.has\("v3-real-workspace"\)/);
assert.match(main,/<AccessGate><V3RealWorkspace \/><\/AccessGate>/);
assert.match(component,/currentStorageScope\(\)/);
assert.match(component,/listRecords\(\)\.then/);
assert.match(component,/snapshot\.scope===actualScope/);
assert.match(component,/useCachedMediaSrc\(media\)/);
assert.match(component,/useCachedMediaSrc\(primaryMedia\(record\)\)/);
assert.match(component,/resolveMediaSource\(asset,true\)/);
const archive=await readFile(new URL("../src/archive.tsx",import.meta.url),"utf8");
assert.match(component,/<VenueView[\s\S]*?records=\{describeRealArchive\(records\)\.records\}/,
  "The authenticated city page must use the original footprint component with actual archive records");
assert.match(archive,/export function VenueView/);
assert.match(archive,/mode === "city" \? cityCoordinateFallbacks/,
  "Only city-level markers may use the existing approximate city-center fallback");
assert.match(archive,/className="venue-selected-records"/);
assert.match(component,/<V3FeaturedHero posters=\{posters\}/);
assert.match(component,/knownLocalWriter\(localStorage,scope,accountEndpoint\)/,
  "A previously verified owner can edit local records when WAN is unavailable");
assert.match(component,/canSaveLocalAccountDraft\(scope,currentStorageScope\(\),access\.user\?\.id/,
  "Offline drafts must remain bound to the active signed-in owner");
const writerSource=await readFile(new URL("../src/core/application/localWriterMode.ts",import.meta.url),"utf8");
const writer={};
new Function("exports",ts.transpileModule(writerSource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(writer);
const cache=new Map();
const storage={getItem:k=>cache.get(k)??null,setItem:(k,v)=>cache.set(k,v),removeItem:k=>cache.delete(k)};
const owner="11111111-2222-4333-8444-555555555555",other="66666666-7777-4888-8999-aaaaaaaaaaaa",endpoint="https://example.invalid";
assert.equal(writer.knownLocalWriter(storage,owner,endpoint),false);
writer.rememberLocalWriter(storage,owner,endpoint,"v3");
assert.equal(writer.knownLocalWriter(storage,owner,endpoint),true);
assert.equal(writer.knownLocalWriter(storage,other,endpoint),false);
assert.equal(writer.knownLocalWriter(storage,owner,"https://other.invalid"),false);
assert.equal(writer.canSaveLocalAccountDraft(owner,owner,owner,true),true);
assert.equal(writer.canSaveLocalAccountDraft(owner,other,owner,true),false);
assert.equal(writer.canSaveLocalAccountDraft(owner,owner,other,true),false);
assert.equal(writer.canSaveLocalAccountDraft(owner,owner,owner,false),false);
writer.rememberLocalWriter(storage,owner,endpoint,"v2");
assert.equal(writer.knownLocalWriter(storage,owner,endpoint),false);
assert.match(component,/canEditLocal=validScope && access\.mode==="device" && actualScope==="device-local"/,
  "No authenticated cloud account can use the early V3 local editor");
assert.match(component,/saveRecordDraft\(new IndexedDbRecordRepository\(editing.scope\),draft,editing.baseline\)/,
  "Editors must use atomic conditional save against the opened version");
assert.match(component,/result.status==="review-required"/,
  "Conflicts must keep the user's draft rather than overwrite another tab");
assert.match(component,/onSave=\{saveLocalDraft\}/);
assert.match(component,/canEditAccount=validScope && access\.mode==="account"/,
  "Only a verified active account can enable the V3 account editor");
assert.match(component,/cloudMode\.mode==="v3"/);
assert.match(component,/await requireAuthorizedWriter\(editing\.scope\)/,
  "The editor must revalidate owner scope before each local save");
assert.match(component,/await scoped\.runtime\.writerMode\(\)!=="v3"/,
  "Manual sync must revalidate server cutover before every transfer");
assert.match(component,/v2AutoSyncDisabled:true/);
assert.match(component,/initialTransferApproved:push\+pull>0/);
assert.match(component,/syncStatusUnavailable\(error\)/);
assert.match(component,/网络未连接/);
assert.match(component,/图片待核验/);
assert.equal((component.match(/\.synchronize\(/g)||[]).length,4,
  "Only four gated V3 paths may synchronize: initial pull, manual, CDN recovery and reviewed reconnection");
assert.match(component,/setSyncIssue\(describeSyncAudit\(audit\)\);\s*const result=await scoped\.runtime\.synchronize/,
  "WAN reconnection reports conflicts and still transfers independent records");
assert.match(component,/if\(local\.length===0\)/,
  "Automatic first-device restore must never overwrite pre-existing local history");
assert.match(component,/review\.actions\["push-new"\]===0/,
  "Automatic restore must never silently upload local records");
assert.doesNotMatch(component,/saveRecord\(|\.upsert\(|\.compareAndSwap\(|replaceAllRecords\(|\.remove\(|deleteRecord\(/,
  "The workspace must never bypass optimistic local saves or call raw cloud writes");
assert.doesNotMatch(component,/demoShows|demoPosters|demoData|mockCloud/);
assert.match(styles,/@media\(max-width:610px\)/);
console.log("V3 real archive read-model and isolated UI passed: 200 records, 20 cities, deletion and cancellation exclusions, search, real account scope and no writes.");
