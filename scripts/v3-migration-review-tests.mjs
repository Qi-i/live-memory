import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

async function load(relative, imports = {}) {
  const source = await readFile(new URL(relative, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("exports", "require", code)(exports, name => {
    if (Object.hasOwn(imports, name)) return imports[name];
    throw new Error("Unexpected V3 review dependency: " + name);
  });
  return { exports, source };
}
const revision = await load("../src/core/sync/revision.ts");
const policy = await load("../src/core/sync/policy.ts");
const review = await load("../src/core/application/reviewMigrationReadOnly.ts", {
  "../sync/revision": revision.exports,
  "../sync/policy": policy.exports,
});

const record = (id, title) => ({
  id, title, date: "2026-08-10", city: "Test", artists: [],
  media: [], mediaTombstones: [], tags: [], updatedAt: "2026-11-09T00:00:00Z",
});
function fixture(locals, remotes, bases = new Map()) {
  const local = { scope:"scope-a", list: async()=>structuredClone(locals) };
  const cloud = {
    provider: "personal", identity:"provider-a", accountScope:"scope-a", includeMedia:true,
    list: async()=>structuredClone(remotes).map(row=>({record:row,serverRevision:"1"})),
  };
  return [local,cloud,{read:(id)=>bases.get(id)}];
}
const unchanged = record("x","Concert");
let result = await review.exports.reviewMigrationReadOnly(...fixture([unchanged],[unchanged]));
assert.equal(result.total,0);
assert.equal(result.items.length,0);

const first=record("a","Original");
const changed={...first,title:"Updated by device"};
result=await review.exports.reviewMigrationReadOnly(...fixture([changed],[first]));
assert.equal(result.total,1);
assert.equal(result.items[0].action,"unbased-divergence");
assert.deepEqual(result.items[0].differingFields,["title"]);
assert.equal(result.items[0].title,changed.title);
assert.equal(JSON.stringify(result.items[0].differingFields).includes(changed.title),false);

const digest = await revision.exports.recordRevision(first);
result=await review.exports.reviewMigrationReadOnly(...fixture([changed],[first],new Map([["a",digest]])));
assert.equal(result.items[0].action,"push");
const remoteChanged={...first,title:"Cloud changed independently"};
result=await review.exports.reviewMigrationReadOnly(...fixture([changed],[remoteChanged],new Map([["a",digest]])));
assert.equal(result.items[0].action,"conflict");
assert.deepEqual(result.items[0].differingFields,["title"]);

result=await review.exports.reviewMigrationReadOnly(...fixture(
  [record("local","Only local")], [record("remote","Only remote")]));
assert.deepEqual(result.items.map(row=>row.action),["push-new","pull-new"]);
result=await review.exports.reviewMigrationReadOnly(...fixture(
  [record("local","Only local")], [],new Map([["local",digest]])));
assert.equal(result.items[0].action,"defer-absence");

const all=Array.from({length:125},(_,i)=>record("bulk-"+String(i).padStart(3,"0"),"List "+i));
result=await review.exports.reviewMigrationReadOnly(...fixture(all,[]));
assert.equal(result.total,125);
assert.equal(result.displayed,100);
assert.equal(result.truncated,true);
const keeper=record("z-single","stale web title");
const newer={...keeper,title:"correct App title"};
result=await review.exports.reviewMigrationReadOnly(...fixture([...all,keeper],[newer]),"z-single");
assert.equal(result.total,1);
assert.equal(result.truncated,false);
assert.equal(result.items[0].id,keeper.id);
assert.equal(result.items[0].action,"unbased-divergence");
assert.deepEqual(result.items[0].differences,[{field:"title",local:keeper.title,cloud:newer.title}]);


await assert.rejects(review.exports.reviewMigrationReadOnly(...fixture(
  [record("dup","a"),record("dup","b")],[])),/INVALID_INVENTORY/);
const [a,b,c]=fixture([],[]);
await assert.rejects(review.exports.reviewMigrationReadOnly(a,{...b,accountScope:"wrong"},c),/identity mismatch/);
assert.doesNotMatch(review.source,/\.compareAndSwap\(|\.upsert\(|\.acknowledge\(|\.applyRemoteIfUnchanged\(/,
  "Conflict preview must remain strictly read-only");

const ui=await readFile(new URL("../src/ui/system/V3MigrationPanel.tsx",import.meta.url),"utf8");
const runtime=await readFile(new URL("../src/infrastructure/createV3SyncRuntime.ts",import.meta.url),"utf8");
assert.match(runtime,/async review\(recordId\?:string\): Promise<MigrationReview>/);
assert.match(ui,/await runtime\.review\(\)/);
assert.match(ui,/item\.differingFields\.map\(field=>FIELD_LABELS\[field\]\|\|field\)\.join\("、"\)/);
assert.match(ui,/resolveRecordConflict\(choice.item.id,choice.side,choice.item.localRevision,choice.item.remoteRevision\)/);
assert.match(ui,/确认使用/);
assert.doesNotMatch(ui,/console\.(log|debug|info)\(/);
console.log("V3 real-data migration review passed: no baseline, true conflicts, one-sided, 100-item safety cap, metadata-only output and RLS-scope gate.");

const recover=await load("../src/core/application/recoverUnbasedHistory.ts",{"../sync/revision":revision.exports});
const localRows=Array.from({length:13},(_,i)=>record("history-"+i,"Old title "+i));
const remoteRows=localRows.map((r,i)=>({record:{...r,title:"New title "+i},serverRevision:"4"}));
const allChoices=await Promise.all(localRows.map(async (r,i)=>({id:r.id,
  localRevision:await revision.exports.recordRevision(r),
  remoteRevision:await revision.exports.recordRevision(remoteRows[i].record)})));
const baselines=new Map();
const auditOps=[];
const account="fixture-account";
const localRepo={scope:account,list:async()=>structuredClone(localRows),applyRemoteIfUnchanged:async(before,incoming)=>{
  assert.equal(before.length,13);assert.equal(auditOps.at(-1),"backup");
  auditOps.push("local write");return {acceptedIds:incoming.map(x=>x.id),deferredIds:[]};
}};
const cloudRepo={provider:"secure-account",identity:"fixture",accountScope:account,includeMedia:true,
  listForSync:async()=>structuredClone(remoteRows),prepareIncoming:async r=>r,
  compareAndSwap:async()=>assert.fail("Cloud must not be modified")};
const histLedger={provider:cloudRepo.provider,identity:cloudRepo.identity,accountScope:account,
  snapshot:async()=>new Map(baselines),
  commitIfUnchanged:async(_expected,items)=>{
    auditOps.push("acknowledge"); for(const x of items) baselines.set(x.id,x.revision);
    return {acknowledgedIds:items.map(x=>x.id),deferredIds:[]};
  }};
const args=[localRepo,cloudRepo,histLedger,allChoices,async copies=>{
  assert.deepEqual(copies,localRows);auditOps.push("backup");
},()=>{}];
await assert.rejects(recover.exports.recoverUnbasedHistory(...args.slice(0,4),async()=>{throw Error("backup blocked")},()=>{}),/backup blocked/);
assert.deepEqual(auditOps,[]);
assert.deepEqual(await recover.exports.recoverUnbasedHistory(...args),{updated:13,pending:0});
assert.deepEqual(auditOps,["backup","local write","acknowledge"]);
assert.deepEqual(await recover.exports.recoverUnbasedHistory(...args),{updated:0,pending:13});
baselines.clear();
remoteRows[0].record.title="Changed since preview";
const changedBatch=await recover.exports.recoverUnbasedHistory(...args.slice(0,4),async copies=>{
  assert.deepEqual(copies,localRows.slice(1));auditOps.push("backup");
},()=>{});
assert.deepEqual(changedBatch,{updated:12,pending:1});
assert.equal(baselines.has(localRows[0].id),false);
baselines.clear();
remoteRows[0].record.title="New title 0";
let raceWrites=0;
const race=await recover.exports.recoverUnbasedHistory({...localRepo,applyRemoteIfUnchanged:async(_before,incoming)=>{
  assert.deepEqual(incoming.map(row=>row.id),localRows.slice(1).map(row=>row.id));
  raceWrites++;
  return {acceptedIds:incoming.map(row=>row.id),deferredIds:[]};
}},cloudRepo,histLedger,allChoices,async copies=>{
  assert.deepEqual(copies,localRows);
  remoteRows[0].record.title="Changed during browser backup";
  remoteRows[0].serverRevision="5";
},()=>{});
assert.deepEqual(race,{updated:12,pending:1});
assert.equal(raceWrites,1);
assert.equal(baselines.has(localRows[0].id),false);
console.log("13 missing-history records: preserve local copies, no cloud writes, exact approvals, skip a newer cloud revision.");

const sync=await load("../src/core/application/synchronizeRecords.ts",{
  "../ports/CloudRecordAdapter":{RemoteRevisionChanged:class extends Error{}},
  "../sync/revision":revision.exports,"../sync/policy":policy.exports});
const ledgerSync=await load("../src/core/application/synchronizeWithLedger.ts",{"./synchronizeRecords":sync.exports});
let browserRow=record("device-only-update","Browser title before recovery");
let serverRow={record:{...browserRow,title:"App edit before recovery"},serverRevision:"4"};
baselines.clear();
const browser={scope:account,list:async()=>[structuredClone(browserRow)],applyRemoteIfUnchanged:async(before,incoming)=>{
  assert.deepEqual(before,[browserRow]);
  assert.equal(incoming.length,1);
  browserRow=structuredClone(incoming[0]);
  return {acceptedIds:[browserRow.id],deferredIds:[]};
}};
const accountCloud={...cloudRepo,listForSync:async()=>[structuredClone(serverRow)]};
const approval={id:browserRow.id,localRevision:await revision.exports.recordRevision(browserRow),
  remoteRevision:await revision.exports.recordRevision(serverRow.record)};
assert.deepEqual(await recover.exports.recoverUnbasedHistory(browser,accountCloud,histLedger,[approval],
  async rows=>assert.equal(rows[0].title,"Browser title before recovery"),()=>{}),{updated:1,pending:0});
serverRow={record:{...serverRow.record,title:"Next App edit, same clock timestamp"},serverRevision:"5"};
const subsequent=await ledgerSync.exports.synchronizeWithLedger(browser,accountCloud,histLedger);
assert.deepEqual(subsequent.reviews,[]);
assert.deepEqual(subsequent.downloadedIds,[browserRow.id]);
assert.deepEqual(subsequent.uploadedIds,[]);
assert.equal(browserRow.title,serverRow.record.title);
assert.equal(baselines.get(browserRow.id),await revision.exports.recordRevision(serverRow.record));
console.log("After one-time migration, another device edit pulls and records the new common version without review.");

// Same authenticated fixture through review, count-only audit, and real transfer.
// No credentials, servers, original archives, or backup files are used.
const deltaNow=Date.parse("2026-12-18T12:00:00Z");
const image={id:"poster",recordId:"fixture",kind:"poster",src:"",storagePath:"account/fixture/poster",title:"旧标题"};
const orig={...record("fixture","演出样本"),createdAt:"2026-12-01T00:00:00Z",updatedAt:"2026-12-10T08:00:00+08:00",media:[image]};
const fresh={...orig,updatedAt:"2026-12-17T08:01:00+08:00",media:[{...image,title:"新标题"}]};
const [modelLocal,modelCloud,noHistory]=fixture([orig],[fresh]);
modelCloud.provider="secure-account";
const inspectAccount=(l,c)=>review.exports.reviewMigrationReadOnly(l,c,noHistory,undefined,deltaNow);
const aud=await load("../src/core/application/auditSyncReadOnly.ts",{"../sync/revision":revision.exports,"../sync/policy":policy.exports});
const inspect=await inspectAccount(modelLocal,modelCloud);
assert.deepEqual([inspect.items[0].action,inspect.items[0].reason],["unbased-divergence","baseline-migration-required"]);
assert.equal((await aud.exports.auditSyncReadOnly(modelLocal,modelCloud,noHistory,deltaNow)).actions["unbased-divergence"],1);
const transferred=await sync.exports.synchronizeRecords({...modelLocal,applyRemoteIfUnchanged:async(_before,incoming)=>({acceptedIds:incoming.map(i=>i.id),deferredIds:[]})},modelCloud,{...noHistory,acknowledge(){}},{webClock:deltaNow});
assert.deepEqual(transferred.downloadedIds,[]);assert.equal(transferred.reviews.length,1);
const untouched={...orig,title:"尚未确认的编辑",media:[{...image,storagePath:"",src:"data:image/png;base64,LOCAL"}]};
const withDraft=await inspectAccount({...modelLocal,list:async()=>[untouched]},modelCloud);
assert.deepEqual([withDraft.items[0].action,withDraft.items[0].evidence],["unbased-divergence","media"]);
const nearCloud={...fresh,title:"另一设备编辑",updatedAt:"2026-12-10T00:05:00Z"};
const near=await inspectAccount(modelLocal,{...modelCloud,list:async()=>[{record:nearCloud,serverRevision:"1"}]});
assert.deepEqual([near.items[0].action,near.items[0].evidence],["unbased-divergence","media"]);
assert.ok(near.items[0].differingFields.includes("title")&&near.items[0].differingFields.includes("media"));
const beyond=await review.exports.reviewMigrationReadOnly(...fixture(all,[]),undefined,deltaNow,100);
assert.equal(beyond.items.length,25);assert.equal(beyond.items[0].id,all[100].id);assert.equal(beyond.truncated,false);
console.log("Account inbox regression: changed media title remains conflicting; mixed unsent photo & title survives; actual mixed fields and items beyond first hundred visible.");

// Phone adds a first/new verified poster while updating the venue in a stale
// browser with no common baseline. Other missing concerts may have any status.
const addedPoster={...image,id:"poster-2",storagePath:"account/fixture/poster-2",
  createdAt:"2026-12-17T00:00:24.001234Z",updatedAt:"2026-12-17T00:00:24.001234Z"};
const mobile={...orig,venue:"updated venue",updatedAt:fresh.updatedAt,media:[image,addedPoster]};
const extra=Array.from({length:13},(_,index)=>({...orig,id:"phone-"+index,media:[],
  status:["planned","wish","watched"][index%3], ...(index===12?{deletedAt:fresh.updatedAt}:{})}));
let replica=[orig], receipts=new Map(), uploaded=0, verified=0;
const [stale,phone]=fixture([], [mobile,...extra]);
stale.list=async()=>structuredClone(replica);phone.provider="secure-account";
phone.compareAndSwap=async()=>{uploaded++;throw Error("unexpected upload");};
phone.prepareIncoming=async row=>{if(row.id===orig.id)verified++;return row;};
const history={read:id=>receipts.get(id),acknowledge:rows=>rows.forEach(r=>receipts.set(r.id,r.revision))};
stale.applyRemoteIfUnchanged=async(before,incoming)=>{
  for(const r of incoming)replica=[...replica.filter(local=>local.id!==r.id),r];
  return {acceptedIds:incoming.map(r=>r.id),deferredIds:[]};};
const initialAudit=await aud.exports.auditSyncReadOnly(stale,phone,history,deltaNow);
assert.deepEqual([initialAudit.actions.pull,initialAudit.actions["pull-new"],initialAudit.unresolved],[0,13,1]);
assert.equal((await inspectAccount(stale,phone)).items.find(i=>i.id===orig.id).action,"unbased-divergence");
const checked=await sync.exports.synchronizeRecords(stale,phone,history,{webClock:deltaNow,newRecordPolicy:"both"});
assert.deepEqual([checked.downloadedIds.length,checked.reviews.length,uploaded,verified],[13,1,0,0]);
assert.equal(replica.find(r=>r.id===orig.id).venue,orig.venue);
assert.ok(replica.find(r=>r.id==="phone-12").deletedAt,"trash is never restored as an active event");
assert.equal((await aud.exports.auditSyncReadOnly(stale,phone,history,deltaNow)).actions.unchanged,13);

async function additionDecision(here,there){
  const [l,c]=fixture([here],[there]);c.provider="secure-account";
  return (await inspectAccount(l,c)).items[0]?.action;
}
assert.equal(await additionDecision({...orig,media:[]},{...mobile,media:[addedPoster]}),"unbased-divergence");
// Android native_memory_media_upload sets both asset timestamps AND parent
// updatedAt to precisely the same UTC instant, after verifying original bytes.
assert.equal(await additionDecision(orig,{...mobile,updatedAt:addedPoster.createdAt}),"unbased-divergence");
for(const stamp of [orig.updatedAt,"2026-12-25T00:00:00Z","2026-02-31T00:00:00Z","",undefined]){
  assert.equal(await additionDecision(orig,{...mobile,media:[image,{...addedPoster,createdAt:stamp}]}),"unbased-divergence");
}
assert.equal(await additionDecision({...orig,media:[{...image,storagePath:"",src:"data:image/png;base64,LOCAL"}]},mobile),"unbased-divergence");
assert.equal(await additionDecision({...orig,media:[{...image,src:"blob:local-pending-edit"}]},mobile),"unbased-divergence");
assert.equal(await additionDecision(orig,{...mobile,media:[addedPoster]}),"unbased-divergence");
assert.equal(await additionDecision(orig,{...mobile,media:[image,{...addedPoster,recordId:"other"}]}),"unbased-divergence");
assert.equal(await additionDecision(orig,{...mobile,media:[image,{...addedPoster,storagePath:""}]}),"unbased-divergence");
assert.equal(await additionDecision(orig,{...mobile,mediaTombstones:[{id:"unrelated",deletedAt:fresh.updatedAt}]}),"unbased-divergence");
console.log("Stale venue + later cloud poster + 13 phone-only rows including trash: zero uploads, 13 safely reconciled; venue conflict kept; ambiguous originals retained.");

// An equal-time, missing-baseline Android seat chart and richer technical
// metadata form a strict superset. Same human-readable title is never identity.
const enrich={...orig,media:[{...image,size:110592},{...addedPoster,kind:"seat-map",size:726016}]};
assert.equal(await additionDecision(orig,enrich),"pull");
for(const change of [
  {...orig,title:"local edit"},
  {...orig,media:[{...image,id:"different-id"}]},
  {...orig,media:[{...image,title:"local label"}]},
  {...orig,media:[{...image,size:333}]},
  {...orig,media:[{...image,storagePath:"account/fixture/distinct-original"}]},
  {...orig,media:[{...image,src:"data:image/png;base64,LOCAL"}]},
  {...orig,mediaTombstones:[{id:addedPoster.id,deletedAt:orig.updatedAt}]}
])assert.equal(await additionDecision(change,enrich),"unbased-divergence");
const [priorLocal,priorCloud]=fixture([orig],[enrich]);priorCloud.provider="secure-account";
const prior=await review.exports.reviewMigrationReadOnly(priorLocal,priorCloud,{read:()=>"older-common-revision"},undefined,deltaNow);
assert.equal(prior.items[0].action,"conflict");
console.log("Same-clock media enrichment: missing seat chart with verified identity auto-pulls; genuine edits, existing deletions, originals and three-way conflicts remain reviewable.");
