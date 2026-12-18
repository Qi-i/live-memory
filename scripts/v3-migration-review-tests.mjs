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
console.log("13 missing-history records: preserve local copies, no cloud writes, exact approvals, skip a newer cloud revision.");
