import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

async function moduleFrom(path, imports = {}) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const javascript = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("exports", "require", javascript)(exports, (name) => {
    if (Object.hasOwn(imports, name)) return imports[name];
    throw new Error("Application core unexpectedly imports " + name);
  });
  return exports;
}
const revisions = await moduleFrom("../src/core/sync/revision.ts");
const policy = await moduleFrom("../src/core/sync/policy.ts");
const app = await moduleFrom("../src/core/sync/applyRemote.ts", { "./revision": revisions });
const ports = await moduleFrom("../src/core/ports/CloudRecordAdapter.ts");
const sync = await moduleFrom("../src/core/application/synchronizeRecords.ts", {
  "../ports/CloudRecordAdapter": ports,
  "../sync/revision": revisions,
  "../sync/policy": policy,
});

const first = {
  schemaVersion: 2, id: "one", title: "原始演出", date: "2026-09-27",
  category: "concert", status: "watched", recordState: "normal",
  city: "北京", venue: "鸟巢", artists: [], lineup: [],
  companions: [], tags: [], setlist: [], sourceChannel: "",
  media: [], favorite: false, colors: ["#000000", "#ffffff"],
  createdAt: "2026-09-27T00:00:00.000Z", updatedAt: "2026-09-27T00:00:00.000Z",
};
const edit = (record, title) => ({ ...record, title, updatedAt: "2026-11-08T00:00:00.000Z" });
const clone = (value) => structuredClone(value);

class MemoryRepo {
  scope = "user-device-1";
  constructor(rows) { this.rows = clone(rows); }
  async list() { return clone(this.rows); }
  async upsert(row) { this.rows = this.rows.filter((item) => item.id !== row.id).concat(clone(row)); }
  async applyRemoteIfUnchanged(snapshot, incoming, options = {}) {
    const result = app.applyRemoteAgainstLive(snapshot, incoming, this.rows, options);
    this.rows = clone(result.records);
    return result;
  }
}

class MemoryCloud {
  accountScope = "user-device-1";
  identity = "personal-instance";
  provider = "personal";
  includeMedia = true;
  onList = null;
  onCompareAndSwap = null;
  constructor(rows) {
    this.byId = new Map(rows.map((row, index) => [row.id, { record: clone(row), serverRevision: String(index + 1) }]));
  }
  async list() {
    if (this.onList) await this.onList();
    return clone([...this.byId.values()]);
  }
  async compareAndSwap(row, expected) {
    if (this.onCompareAndSwap) await this.onCompareAndSwap();
    const old = this.byId.get(row.id);
    if ((old?.serverRevision ?? null) !== expected) throw new ports.RemoteRevisionChanged();
    const next = { record: clone(row), serverRevision: String(Number(old?.serverRevision ?? "0") + 1) };
    this.byId.set(row.id, next);
    return clone(next);
  }
  updateFromOtherDevice(row) {
    const old = this.byId.get(row.id);
    this.byId.set(row.id, { record: clone(row), serverRevision: String(Number(old?.serverRevision ?? "0") + 1) });
  }
}

class MemoryBaselines {
  data = new Map();
  read(id) { return this.data.get(id); }
  acknowledge(entries) { entries.forEach(({ id, revision }) => this.data.set(id, revision)); }
}


const audit=await moduleFrom("../src/core/application/auditSyncReadOnly.ts",{"../sync/revision":revisions,"../sync/policy":policy});
const review=await moduleFrom("../src/core/application/reviewMigrationReadOnly.ts",{"../sync/revision":revisions,"../sync/policy":policy});
const local=new MemoryRepo([{...first,title:"Concert - Beijing站",city:"Beijing",note:"",price:null}]);
const cloud=new MemoryCloud([{...first,title:"Concert",city:"Beijing",note:undefined,price:undefined}]);cloud.provider="secure-account";
const base=new MemoryBaselines();
assert.equal((await audit.auditSyncReadOnly(local,cloud,base)).actions.pull,1);
assert.equal((await review.reviewMigrationReadOnly(local,cloud,base)).items[0].action,"pull");
let run=await sync.synchronizeRecords(local,cloud,base);
assert.equal(run.reviews.length,0);assert.deepEqual(run.downloadedIds,["one"]);assert.equal(base.read("one"),await revisions.recordRevision(cloud.byId.get("one").record));
const l=new MemoryRepo([{...first,note:"local note"}]);const c=new MemoryCloud([{...first,price:80}]);c.provider="secure-account";
const b=new MemoryBaselines();b.data.set("one",await revisions.recordRevision(first));
run=await sync.synchronizeRecords(l,c,b);assert.deepEqual(run.uploadedIds,["one"]);
assert.equal(l.rows[0].note,"local note");assert.equal(l.rows[0].price,80);assert.equal(c.byId.get("one").record.note,"local note");
const unmatched=new MemoryRepo([{...first,title:"Local title",updatedAt:"2026-01-01T00:00:00Z"}]);
const other=new MemoryCloud([{...first,title:"Cloud title",updatedAt:"2026-12-01T00:00:00Z"}]);other.provider="secure-account";
run=await sync.synchronizeRecords(unmatched,other,new MemoryBaselines(),{webClock:Date.parse("2026-12-25")});assert.equal(run.reviews.length,1);assert.equal(run.downloadedIds.length,0);
const deletion=new MemoryCloud([{...first,deletedAt:"2026-12-01T00:00:00Z"}]);deletion.provider="secure-account";
run=await sync.synchronizeRecords(unmatched,deletion,new MemoryBaselines());assert.equal(run.reviews.length,1);
const media={id:"asset",recordId:"one",kind:"poster",src:"",storagePath:"owner/v3/record/asset/"+"a".repeat(64)+".png",createdAt:first.createdAt,updatedAt:first.updatedAt};
const ml=new MemoryRepo([{...first,media:[media]}]);const mc=new MemoryCloud([{...first,media:[{...media,width:640}]}]);mc.provider="secure-account";
const mb=new MemoryBaselines();
mc.prepareIncoming=async()=>{throw Error("V3_ACCOUNT_MEDIA_DOWNLOAD_FAILED")};
run=await sync.synchronizeRecords(ml,mc,mb);assert.equal(run.downloadedIds.length,0);assert.deepEqual(run.mediaDeferredIds,["one"]);assert.equal(mb.read("one"),undefined);
mc.prepareIncoming=async x=>x;run=await sync.synchronizeRecords(ml,mc,mb);assert.equal(run.reviews.length,0);assert.equal(ml.rows[0].media[0].width,640);
const d1={...first,id:"concert-day-one",date:"2026-12-20"},d2={...first,id:"concert-day-two",date:"2026-12-21"};
const dl=new MemoryRepo([d1,d2]),dc=new MemoryCloud([d1,d2]);dc.provider="secure-account";
run=await sync.synchronizeRecords(dl,dc,new MemoryBaselines());assert.equal(dl.rows.length,2);assert.equal(run.reviews.length,0);
const changedDate=new MemoryCloud([{...d1,date:"2026-12-22"},d2]);changedDate.provider="secure-account";
run=await sync.synchronizeRecords(dl,changedDate,new MemoryBaselines());assert.equal(run.reviews.length,1);assert.equal(run.reviews[0].recordId,d1.id);
const rl=new MemoryRepo([{...first,note:"unsent"}]),rc=new MemoryCloud([{...first,price:60}]),rb=new MemoryBaselines();
rc.provider="secure-account";rb.data.set(first.id,await revisions.recordRevision(first));
rc.onCompareAndSwap=async()=>rc.updateFromOtherDevice({...first,price:90});
run=await sync.synchronizeRecords(rl,rc,rb);assert.deepEqual(run.deferredIds,["one"]);assert.equal(rl.rows[0].note,"unsent");assert.equal(rc.byId.get("one").record.price,90);
console.log("Safe actual sync entry: optional/title representations, proven disjoint edits, genuine conflicts and deletion, immutable media retry, distinct dates, CAS race.");

// A touring title can contain its own dash; only the known city suffix is display-only.
const tour={...first,title:"Synthetic—Tour – Beijing市站",city:"Beijing"};
const stripped={...tour,title:"Synthetic—Tour"};
assert.equal((await revisions.safeReconcileRecord(tour,stripped,true))?.kind,"equivalent");
assert.equal(await revisions.safeReconcileRecord({...tour,date:"2026-12-27"},stripped,true),undefined);
assert.equal(await revisions.safeReconcileRecord({...tour,title:"Synthetic—Tour – Other站"},stripped,true),undefined);
