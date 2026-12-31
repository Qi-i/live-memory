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

const local = new MemoryRepo([first]);
const cloud = new MemoryCloud([first]);
const bases = new MemoryBaselines();
let result = await sync.synchronizeRecords(local, cloud, bases);
assert.equal(result.reviews.length, 0);
assert.equal(result.activity.type, "connected");
assert.equal(bases.read(first.id), await revisions.recordRevision(first));

// An established browser may pull new phone records. A new local record
// appearing after preflight must still not be uploaded without approval.
const appendLocal = new MemoryRepo([first, {...first,id:"new-local"}]);
const appendCloud = new MemoryCloud([first, {...first,id:"new-phone"}]);
const appendBases = new MemoryBaselines();
let append = await sync.synchronizeRecords(appendLocal, appendCloud, appendBases,{newRecordPolicy:"none"});
assert.deepEqual(append.downloadedIds,[]);
assert.deepEqual(append.uploadedIds,[]);
append = await sync.synchronizeRecords(appendLocal, appendCloud, appendBases,{newRecordPolicy:"pull-only"});
assert.deepEqual(append.downloadedIds,["new-phone"]);
assert.deepEqual(append.uploadedIds,[]);
assert.ok(append.deferredIds.includes("new-local"));
assert.equal(appendCloud.byId.has("new-local"),false);

// First sign-in on an empty browser. A second tab then creates one draft,
// edits a based row and creates a colliding row while original media are read.
const restoring=new MemoryRepo([]);
const original={...first,id:"existing"};
const collision={...first,id:"collision"};
const missing={...first,id:"to-recover"};
const backupCloud=new MemoryCloud([original,collision,missing]);
const restoreBase=new MemoryBaselines();
assert.deepEqual(await restoring.list(),[]); // visibility at preflight
await restoring.upsert({...first,id:"unsent"});
await restoring.upsert(edit(original,"New edit after preflight"));
restoreBase.data.set(original.id,await revisions.recordRevision(original));
let uploadCalls=0;
backupCloud.onCompareAndSwap=()=>{uploadCalls++;};
backupCloud.prepareIncoming=async row=>{
  if(row.id===collision.id)await restoring.upsert(edit(collision,"Created in second tab"));
  return row;
};
const recovery=await sync.synchronizeRecords(restoring,backupCloud,restoreBase,
  {restoreMissingOnly:true,newRecordPolicy:"pull-only"});
assert.equal(uploadCalls,0);assert.deepEqual(recovery.uploadedIds,[]);
assert.deepEqual(recovery.downloadedIds,[missing.id]);
assert.ok(recovery.deferredIds.includes(collision.id));
assert.equal((await restoring.list()).find(row=>row.id===collision.id).title,"Created in second tab");
assert.equal(backupCloud.byId.get(original.id).record.title,original.title);
assert.equal(backupCloud.byId.has("unsent"),false);
assert.equal(restoreBase.read(collision.id),undefined);
const shell=await readFile(new URL("../src/ui/real/V3RealWorkspace.tsx",import.meta.url),"utf8");
assert.match(shell,/if\(local\.length===0\)\{[\s\S]*?runtime\.synchronize\(\{\s*v2AutoSyncDisabled:true,restoreMissingOnly:true/);
console.log("Empty-browser sign-in restores only missing records: zero uploads of new or edited rows; concurrent local creation preserved.");

// A NORMAL edit: upload once and never create an artificial conflict.
await local.upsert(edit(first, "本机刚修改的标题"));
result = await sync.synchronizeRecords(local, cloud, bases);
assert.deepEqual(result.uploadedIds, ["one"]);
assert.equal(result.reviews.length, 0);
assert.equal(cloud.byId.get("one").record.title, "本机刚修改的标题");
result = await sync.synchronizeRecords(local, cloud, bases);
assert.equal(result.activity.type, "connected");
assert.equal(result.uploadedIds.length, 0);

// Remote-only edit is downloaded and acknowledged without overwriting unrelated items.
cloud.updateFromOtherDevice(edit(first, "手机修改的标题"));
result = await sync.synchronizeRecords(local, cloud, bases);
assert.deepEqual(result.downloadedIds, ["one"]);
assert.equal((await local.list())[0].title, "手机修改的标题");

// Genuine concurrent change after the same acknowledged revision is a review.
await local.upsert(edit(first, "本机再次修改"));
cloud.updateFromOtherDevice(edit(first, "另一台手机也修改"));
result = await sync.synchronizeRecords(local, cloud, bases);
assert.equal(result.reviews[0]?.action, "conflict");
assert.equal(result.uploadedIds.length, 0);
assert.equal((await local.list())[0].title, "本机再次修改");

// Historical records with no common baseline are never automatically overwritten.
const legacyLocal = new MemoryRepo([edit(first, "旧本机版本")]);
const legacyCloud = new MemoryCloud([edit(first, "旧云端版本")]);
const legacy = await sync.synchronizeRecords(legacyLocal, legacyCloud, new MemoryBaselines());
assert.equal(legacy.reviews[0].action, "unbased-divergence");
assert.equal(legacy.downloadedIds.length + legacy.uploadedIds.length, 0);

const isolatedLocal=new MemoryRepo([edit(first,"本机旧记录"),{...first,id:"new-concert",title:"新增演出",date:"2027-01-01"}]);
const isolatedCloud=new MemoryCloud([edit(first,"云端旧记录"),{...first,id:"phone-concert"}]);
const isolated=await sync.synchronizeRecords(isolatedLocal,isolatedCloud,new MemoryBaselines(),{newRecordPolicy:"both"});
assert.deepEqual(isolated.uploadedIds,["new-concert"]);
assert.deepEqual(isolated.downloadedIds,["phone-concert"]);
assert.equal(isolated.reviews.length,1);
assert.equal(isolatedCloud.byId.get("one").record.title,"云端旧记录");
assert.equal((await isolatedLocal.list()).find(row=>row.id==="one").title,"本机旧记录");

// Local editing while the remote query is pending must make its upload defer.
const racingLocal = new MemoryRepo([first]);
const racingCloud = new MemoryCloud([first]);
const racingBase = new MemoryBaselines();
await sync.synchronizeRecords(racingLocal, racingCloud, racingBase);
await racingLocal.upsert(edit(first, "编辑请求 A"));
racingCloud.onList = async () => {
  await racingLocal.upsert(edit(first, "网络返回前的编辑 B"));
};
const race = await sync.synchronizeRecords(racingLocal, racingCloud, racingBase);
assert.deepEqual(race.deferredIds, ["one"]);
assert.equal((await racingLocal.list())[0].title, "网络返回前的编辑 B");
assert.equal(racingCloud.byId.get("one").record.title, "原始演出");

// Server CAS mismatches are retryable; do not label them a confirmed conflict.
racingCloud.onList = null;
racingCloud.onCompareAndSwap = async () => {
  racingCloud.updateFromOtherDevice(edit(first, "云端在提交前被修改"));
  racingCloud.onCompareAndSwap = null;
};
const cas = await sync.synchronizeRecords(racingLocal, racingCloud, racingBase);
assert.deepEqual(cas.deferredIds, ["one"]);
assert.equal(cas.reviews.length, 0);
assert.equal((await racingLocal.list())[0].title, "网络返回前的编辑 B");

// Text-only cloud backups must NEVER lose local poster media or receive ticket scans.
const privatePoster = {
  id: "private-ticket", recordId: first.id, kind: "ticket",
  src: "data:image/png;base64,PRIVATE_TICKET", updatedAt: first.updatedAt,
};
const localText = new MemoryRepo([{ ...first, media: [privatePoster] }]);
const cloudText = new MemoryCloud([{ ...first, media: [] }]);
cloudText.includeMedia = false;
const textBaseline = new MemoryBaselines();
let textResult = await sync.synchronizeRecords(localText, cloudText, textBaseline);
assert.equal(textResult.activity.type, "connected");
cloudText.updateFromOtherDevice({ ...edit(first, "云端文字更新"), media: [] });
textResult = await sync.synchronizeRecords(localText, cloudText, textBaseline);
assert.deepEqual(textResult.downloadedIds, ["one"]);
assert.equal((await localText.list())[0].title, "云端文字更新");
assert.equal((await localText.list())[0].media[0].src, privatePoster.src,
  "Text-only cloud restores must not erase existing local private images");

await localText.upsert({ ...(await localText.list())[0], note: "新增的私人文字备注" });
textResult = await sync.synchronizeRecords(localText, cloudText, textBaseline);
assert.deepEqual(textResult.uploadedIds, ["one"]);
assert.equal(cloudText.byId.get("one").record.note, "新增的私人文字备注");
assert.deepEqual(cloudText.byId.get("one").record.media, [],
  "Text backup must never send local ticket bytes to the account cloud");
assert.equal((await localText.list())[0].media[0].src, privatePoster.src,
  "Acknowledging a text-only upload must not erase local media");

// A record disappearing on one side after a known baseline is ambiguous and
// must not silently reappear on the next sync.
const absenceLocal = new MemoryRepo([first]);
const absenceCloud = new MemoryCloud([first]);
const absenceBaseline = new MemoryBaselines();
await sync.synchronizeRecords(absenceLocal, absenceCloud, absenceBaseline);
absenceLocal.rows = [];
const absent = await sync.synchronizeRecords(absenceLocal, absenceCloud, absenceBaseline);
assert.deepEqual(absent.deferredIds, ["one"]);
assert.equal((await absenceLocal.list()).length, 0);
assert.equal(absenceCloud.byId.size, 1);

const vanishedRemoteLocal = new MemoryRepo([first]);
const vanishedRemoteCloud = new MemoryCloud([first]);
const vanishedRemoteBase = new MemoryBaselines();
await sync.synchronizeRecords(vanishedRemoteLocal, vanishedRemoteCloud, vanishedRemoteBase);
vanishedRemoteCloud.byId.clear();
const remoteAbsent = await sync.synchronizeRecords(vanishedRemoteLocal, vanishedRemoteCloud, vanishedRemoteBase);
assert.deepEqual(remoteAbsent.deferredIds, ["one"]);
assert.equal(vanishedRemoteCloud.byId.size, 0,
  "Do not recreate an ambiguously deleted cloud record without a tombstone");

// A verified cloud CAS can be acknowledged even when a newer local edit arrived
// after the network request; the new local edit remains pending for next upload.
const lateLocal = new MemoryRepo([first]);
const lateCloud = new MemoryCloud([first]);
const lateBase = new MemoryBaselines();
await sync.synchronizeRecords(lateLocal, lateCloud, lateBase);
await lateLocal.upsert(edit(first, "第一版已准备上传"));
lateCloud.onCompareAndSwap = async () => {
  await lateLocal.upsert(edit(first, "用户保存了第二版"));
  lateCloud.onCompareAndSwap = null;
};
const lateResult = await sync.synchronizeRecords(lateLocal, lateCloud, lateBase);
assert.deepEqual(lateResult.uploadedIds, ["one"]);
assert.deepEqual(lateResult.deferredIds, ["one"]);
assert.equal((await lateLocal.list())[0].title, "用户保存了第二版");
assert.equal(lateCloud.byId.get("one").record.title, "第一版已准备上传");
assert.equal(lateBase.read("one"), await revisions.recordRevision(lateCloud.byId.get("one").record),
  "An acknowledged baseline must describe the real remote version, not the newer unsent local draft");
const secondPush = await sync.synchronizeRecords(lateLocal, lateCloud, lateBase);
assert.deepEqual(secondPush.uploadedIds, ["one"]);
assert.equal(lateCloud.byId.get("one").record.title, "用户保存了第二版");

// A cloud-signed URL is NOT an offline backup. A failed image recovery
// must abort any downloaded record / baseline without rewriting IndexedDB.
const offlineLocal = new MemoryRepo([first]);
const offlineCloud = new MemoryCloud([first]);
const offlineBase = new MemoryBaselines();
await sync.synchronizeRecords(offlineLocal, offlineCloud, offlineBase);
const offlineAck = offlineBase.read("one");
offlineCloud.updateFromOtherDevice(edit(first,"新手机上传的离线海报"));
offlineCloud.prepareIncoming = async () => {
  throw new Error("V3_OFFLINE_MEDIA_DOWNLOAD_FAILED");
};
const blockedMedia=await sync.synchronizeRecords(offlineLocal,offlineCloud,offlineBase);
assert.equal(blockedMedia.downloadedIds.length,0);
assert.deepEqual(blockedMedia.deferredIds,["one"]);
assert.equal((await offlineLocal.list())[0].title, first.title,
  "Local archive must remain unchanged when remote image materialization fails");
assert.equal(offlineBase.read("one"),offlineAck,
  "No baseline may acknowledge an image whose bytes are unavailable");
offlineCloud.prepareIncoming = async row => row;
const offlineRecovered = await sync.synchronizeRecords(offlineLocal, offlineCloud, offlineBase);
assert.deepEqual(offlineRecovered.downloadedIds,["one"]);
assert.equal((await offlineLocal.list())[0].title,"新手机上传的离线海报");

// Duplicates and malformed server revisions are a mandatory fail-closed
// condition, not a timestamp conflict or a situation where Map chooses a winner.
const ambiguousLocal = new MemoryRepo([first]);
const ambiguousCloud = new MemoryCloud([first]);
const ambiguousBaseline = new MemoryBaselines();
let ambiguousWrites = 0;
ambiguousCloud.list = async () => [
  { record: edit(first, "remote-A"), serverRevision: "1" },
  { record: edit(first, "remote-B"), serverRevision: "2" },
];
ambiguousCloud.compareAndSwap = async () => { ambiguousWrites++; throw Error("MUST_NOT_WRITE"); };
await assert.rejects(sync.synchronizeRecords(ambiguousLocal, ambiguousCloud, ambiguousBaseline),
  /V3_SYNC_AMBIGUOUS_SNAPSHOT/);
assert.equal(ambiguousWrites,0);
assert.equal(ambiguousBaseline.data.size,0);
assert.equal((await ambiguousLocal.list())[0].title,first.title);

const duplicatedLocal = new MemoryRepo([first,edit(first,"local collision")]);
await assert.rejects(sync.synchronizeRecords(duplicatedLocal,
  new MemoryCloud([first]),new MemoryBaselines()),/V3_SYNC_AMBIGUOUS_SNAPSHOT/);

for(const malformed of ["", "0", "nan", null]) {
  const badCloud=new MemoryCloud([first]);
  badCloud.list=async()=>[{record:first,serverRevision:malformed}];
  await assert.rejects(sync.synchronizeRecords(new MemoryRepo([first]),
    badCloud,new MemoryBaselines()),/V3_SYNC_AMBIGUOUS_SNAPSHOT/);
}
const badIds=new MemoryCloud([first]);
badIds.list=async()=>[{record:{...first,id:""},serverRevision:"1"}];
await assert.rejects(sync.synchronizeRecords(new MemoryRepo([first]),
  badIds,new MemoryBaselines()),/V3_SYNC_AMBIGUOUS_SNAPSHOT/);
const invalidRecord=new MemoryCloud([first]);
invalidRecord.list=async()=>[{record:null,serverRevision:"1"}];
await assert.rejects(sync.synchronizeRecords(new MemoryRepo([first]),
  invalidRecord,new MemoryBaselines()),/V3_SYNC_AMBIGUOUS_SNAPSHOT/);

// Cross-account processing must fail BEFORE reading or mutating records.
const unrelated = new MemoryCloud([first]);
unrelated.accountScope = "another-account";
await assert.rejects(sync.synchronizeRecords(local, unrelated, bases), /scope/i);

console.log("V3 application sync tests passed: normal edits, remote-only updates, real concurrency, legacy migration, in-flight edits, CAS and scope.");


const audit = await moduleFrom("../src/core/application/auditSyncReadOnly.ts", {
  "../sync/revision": revisions, "../sync/policy": policy,
});
const oldArchive=Array.from({length:36},(_,i)=>({...first,id:"archive-"+i}));
const browser=new MemoryRepo(oldArchive), appCloud=new MemoryCloud(oldArchive), browserBase=new MemoryBaselines();
appCloud.provider="secure-account";
await sync.synchronizeRecords(browser,appCloud,browserBase);
for(const day of [15,16,17]){
  for(const row of oldArchive)appCloud.updateFromOtherDevice({
    ...row,title:"phone edit "+day+" "+row.id,updatedAt:`2026-12-${day}T00:00:00Z`,
  });
}
appCloud.updateFromOtherDevice({...first,id:"new-from-app"});
const beforePull=await audit.auditSyncReadOnly(browser,appCloud,browserBase);
assert.equal(beforePull.actions.pull,36);
assert.equal(beforePull.actions["pull-new"],1);
assert.equal(beforePull.unresolved,0);
assert.deepEqual(audit.describeSyncAudit(beforePull),{label:"待同步",detail:"37 条待从云端下载。"});
appCloud.onCompareAndSwap=()=>{throw Error("A pull must not write the cloud")};
const pulled=await sync.synchronizeRecords(browser,appCloud,browserBase,{newRecordPolicy:"both"});
assert.equal(pulled.downloadedIds.length,37);
assert.equal(audit.describeSyncRun(pulled),null);
assert.equal(audit.describeSyncAudit(await audit.auditSyncReadOnly(browser,appCloud,browserBase)),null);
assert.equal(audit.describeSyncRun(legacy).detail,"1 条缺少上次同步记录，需核对两端内容。");
assert.equal(audit.describeSyncRun(result).detail,"1 条在网页和云端均有修改，需核对。");
assert.equal(audit.describeSyncRun(cas).label,"待同步");
console.log("37 App-side changes are pending downloads and sync without conflicts.");

const at="2026-12-18T12:00:00Z",later="2026-12-18T12:08:00Z",now=Date.parse("2026-12-18T13:00:00Z");
const dated={...first,createdAt:"2026-01-01T00:00:00Z",updatedAt:at};
const old13=Array.from({length:13},(_,i)=>({...dated,id:"web-old-"+i}));
const newer13=old13.map(r=>({...r,title:"App "+r.id,artists:["App artist"],sourceChannel:"大麦",updatedAt:later}));
const oldBrowser=new MemoryRepo(old13), newerCloud=new MemoryCloud(newer13), emptyHistory=new MemoryBaselines();
newerCloud.provider="secure-account";
newerCloud.onCompareAndSwap=()=>{throw Error("Legacy Web rows must not upload")};
newerCloud.prepareIncoming=async row=>{
  if(row.id===old13[12].id)throw Error("V3_OFFLINE_MEDIA_UNAVAILABLE");
  return row;
};
assert.equal((await audit.auditSyncReadOnly(oldBrowser,newerCloud,emptyHistory,now)).actions["unbased-divergence"],13);
const recovered=await sync.synchronizeRecords(oldBrowser,newerCloud,emptyHistory,{webClock:now});
assert.equal(recovered.downloadedIds.length,0);
assert.equal(recovered.reviews.length,13);
assert.equal(recovered.mediaDeferredIds,undefined);
assert.deepEqual((await oldBrowser.list()).find(r=>r.id===old13[0].id),old13[0]);
assert.deepEqual((await oldBrowser.list()).find(r=>r.id===old13[12].id),old13[12]);
assert.equal(emptyHistory.read(old13[12].id),undefined);

function decision(local,remote,base){
  return policy.decideRecordSync({localRevision:"local",remoteRevision:"remote",acknowledgedRevision:base,
    editClock:{local,remote,now}}).action;
}
assert.equal(decision(at,later),"unbased-divergence");
assert.equal(decision("2026-12-17T11:50:00.000000Z","2026-12-17T12:07:32.801496Z"),"unbased-divergence");
assert.equal(decision("2026-12-17T11:50:00.000000Z","2026-12-17T12:07:32.801496+00:00"),"unbased-divergence");
assert.equal(decision("2026-12-17T19:50:00.000000+08:00","2026-12-17T04:07:32.801496-08:00"),"unbased-divergence");
assert.equal(decision("2026-12-17T20:07:33+08:00","2026-12-17T04:07:32.801496-08:00"),"unbased-divergence");
assert.equal(decision(at,"2026-02-30T20:08:00+08:00"),"unbased-divergence");
assert.equal(decision(later,at),"unbased-divergence");
assert.equal(decision(at,"2026-12-18T12:05:00Z","base"),"conflict");
assert.equal(decision(at,"2026-12-18T12:05:00.001Z","base"),"conflict");
assert.equal(decision(later,at,"base"),"conflict");
assert.equal(decision(at,"2026-12-18T14:00:00Z","base"),"conflict");
assert.equal(decision(at,"2026-02-30T12:08:00Z"),"unbased-divergence");
assert.equal(decision(undefined,later,"local"),"pull");
assert.equal(decision(later,undefined,"remote"),"push");
const raceLocal=new MemoryRepo([old13[0]]),raceCloud=new MemoryCloud([newer13[0]]),raceBase=new MemoryBaselines();
raceCloud.provider="secure-account";
raceBase.data.set(old13[0].id,await revisions.recordRevision(old13[0]));
raceCloud.prepareIncoming=async row=>{raceLocal.rows[0]={...old13[0],title:"Draft while downloading"};return row};
const editedWhileDownloading=await sync.synchronizeRecords(raceLocal,raceCloud,raceBase,{webClock:now});
assert.equal(editedWhileDownloading.downloadedIds.length,0);
assert.equal((await raceLocal.list())[0].title,"Draft while downloading");
assert.equal(raceBase.read(old13[0].id),await revisions.recordRevision(old13[0]));
const stored={id:"stored-poster",kind:"poster",recordId:dated.id,src:"signed",storagePath:"private/original",width:300};
const mediaOnlyLocal=new MemoryRepo([{...dated,media:[stored]}]);
const mediaOnlyRemote=new MemoryCloud([{...dated,updatedAt:later,media:[{...stored,width:640}]}]);
mediaOnlyRemote.provider="secure-account";
const mediaOnlyBase=new MemoryBaselines();
assert.equal((await audit.auditSyncReadOnly(mediaOnlyLocal,mediaOnlyRemote,mediaOnlyBase,now)).actions["unbased-divergence"],1);
assert.equal((await sync.synchronizeRecords(mediaOnlyLocal,mediaOnlyRemote,mediaOnlyBase,{webClock:now})).reviews.length,1);
const pendingMedia=new MemoryRepo([{...dated,media:[{...stored,src:"data:image/png;base64,abc",storagePath:undefined}]}]);
const pendingResult=await sync.synchronizeRecords(pendingMedia,mediaOnlyRemote,new MemoryBaselines(),{webClock:now});
assert.equal(pendingResult.downloadedIds.length,0);
assert.equal(pendingResult.reviews[0].action,"unbased-divergence");
console.log("Authenticated Web sync: thirteen unbased differences remain conflicts; known history and in-flight draft protection; clock parses are diagnostic only.");

const instructions=await moduleFrom("../src/core/application/importInstructionNote.ts");
const cleanup=await moduleFrom("../src/core/application/cleanImportInstructions.ts",{
  "../ports/CloudRecordAdapter":ports,"../sync/revision":revisions,"./importInstructionNote":instructions,
});
const templateA="音乐节记录按每日独立保存，支持多艺人阵容和现场照片墙。";
const templateB="由手机截图批量导入；可继续补充票根原图、座位图和现场精选照片。";
const imported=Array.from({length:8},(_,i)=>({
  ...first,id:"import-"+i,note:i===7?templateB:templateA,
  media:[{id:"poster-"+i,recordId:"import-"+i,kind:"poster",src:"",storagePath:"private/original-"+i}]
}));
const realNotes=[{...first,id:"price-1",note:"公开票价 380–1280"},{...first,id:"price-2",note:"票档待更新 580"},
  {...first,id:"manual",note:templateA+" 我的备注不应清除"}];
const cleanupLocal=new MemoryRepo([...imported,...realNotes]);
const cleanupCloud=new MemoryCloud([...imported,...realNotes]);
const cleanupRead=()=>cleanupCloud.list();
const approved=await cleanup.previewImportInstructions(cleanupLocal,cleanupRead,()=>{});
assert.equal(approved.approvals.length,8);
assert.equal(approved.skipped,0);
assert.deepEqual((await cleanupCloud.list()).map(x=>x.record),[...imported,...realNotes]);
// Two different failure points: stale local editor before the request; cloud CAS race after read.
await cleanupLocal.upsert({...imported[0],note:"A local personal edit"});
let CASCount=0;
const cleaned=await cleanup.cleanImportInstructions(cleanupLocal,cleanupRead,async(next,before)=>{
  CASCount++;
  if(next.id===imported[1].id)cleanupCloud.updateFromOtherDevice({...imported[1],note:"A cloud personal edit"});
  if(next.id===imported[2].id)await cleanupLocal.upsert({...imported[2],note:"A draft written during upload"});
  assert.equal(next.note,undefined);
  const {note,updatedAt,...originalFields}=before.record;
  const {updatedAt:newTime,...resultFields}=next;
  assert.deepEqual(resultFields,originalFields,"Only note and edit clock may change");
  return cleanupCloud.compareAndSwap(next,before.serverRevision);
},async()=>true,approved.approvals,()=>{});
assert.equal(CASCount,7);
assert.deepEqual(cleaned,{updated:6,skipped:2,localPending:1,uncertain:0,notAttempted:0});
for(const note of realNotes)assert.deepEqual(cleanupCloud.byId.get(note.id).record,note);
assert.equal(cleanupCloud.byId.get(imported[1].id).record.note,"A cloud personal edit");
assert.equal((await cleanupLocal.list()).find(row=>row.id===imported[2].id).note,"A draft written during upload");
assert.equal((await cleanup.previewImportInstructions(cleanupLocal,cleanupRead,()=>{})).approvals.length,0);
console.log("Historical import cleanup: eight exact matches, no receipt/price/personal note loss, server CAS race and local draft preserved.");


// An unrelated expired Storage signing call must not block a text-only
// update. Changed private originals still require per-record verification.
const blockedPhoto={...first,id:"other-photo",media:[{id:"private-media",recordId:"other-photo",kind:"poster",storagePath:"opaque",src:""}]};
const photoCaseLocal=new MemoryRepo([first]);
const photoCaseCloud=new MemoryCloud([first]);
photoCaseCloud.provider="secure-account";
const photoCaseBase=new MemoryBaselines();
await sync.synchronizeRecords(photoCaseLocal,photoCaseCloud,photoCaseBase);
photoCaseCloud.updateFromOtherDevice(edit(first,"new cloud title"));
photoCaseCloud.updateFromOtherDevice(blockedPhoto);
photoCaseCloud.listForSync=photoCaseCloud.list.bind(photoCaseCloud);
photoCaseCloud.list=async()=>{throw Error("V3_ACCOUNT_MEDIA_SIGNING_FAILED")};
photoCaseCloud.prepareIncoming=async(row)=>{
  if(row.id==="other-photo")throw Error("V3_ACCOUNT_MEDIA_DOWNLOAD_FAILED");
  return row;
};
const preflight=await audit.auditSyncReadOnly(photoCaseLocal,photoCaseCloud,photoCaseBase);
assert.equal(preflight.actions.pull,1);
assert.equal(preflight.actions["pull-new"],1);
const isolatedPhoto=await sync.synchronizeRecords(photoCaseLocal,photoCaseCloud,photoCaseBase,{newRecordPolicy:"both"});
assert.deepEqual(isolatedPhoto.downloadedIds,["one"]);
assert.deepEqual(isolatedPhoto.deferredIds,["other-photo"]);
assert.equal((await photoCaseLocal.list()).find(r=>r.id==="one").title,"new cloud title");
assert.equal(photoCaseBase.read("other-photo"),undefined);
console.log("Verified account text sync is independent of unrelated media-signing or download failure.");

// A disabled/quota-limited browser cache used to abort the whole round.
const noCache={...blockedPhoto,id:"cache-blocked"};
photoCaseCloud.updateFromOtherDevice(noCache);
photoCaseCloud.updateFromOtherDevice(edit(first,"App title after cache error"));
photoCaseCloud.prepareIncoming=async(row)=>{
  if(row.id==="cache-blocked")throw Error("V3_OFFLINE_CACHE_UNAVAILABLE");
  if(row.id==="other-photo")throw Error("V3_ACCOUNT_MEDIA_DOWNLOAD_FAILED");
  return row;
};
const phases=[];
const cacheFailure=await sync.synchronizeRecords(photoCaseLocal,photoCaseCloud,photoCaseBase,{newRecordPolicy:"both",onPhase:phase=>phases.push(phase)});
assert.deepEqual(phases,["read","compare","download"]);
assert.deepEqual(cacheFailure.downloadedIds,["one"]);
assert.deepEqual(new Set(cacheFailure.mediaDeferredIds),new Set(["other-photo","cache-blocked"]));
assert.equal(audit.describeSyncRun(cacheFailure).label,"图片待核验");
assert.equal((await photoCaseLocal.list())[0].title,"App title after cache error");
assert.equal(photoCaseBase.read("cache-blocked"),undefined);
// Session-scope changes still fail closed rather than being treated as media issues.
photoCaseCloud.prepareIncoming=async()=>{throw Error("V3_OFFLINE_ACCOUNT_CHANGED");};
await assert.rejects(sync.synchronizeRecords(photoCaseLocal,photoCaseCloud,photoCaseBase,{newRecordPolicy:"both"}),/V3_OFFLINE_ACCOUNT_CHANGED/);

assert.equal(audit.describeRecordSyncStatus({missingHistory:13}).label,"版本待对齐");
assert.equal(audit.describeRecordSyncStatus({conflicts:1}).label,"两端改动待合并");
assert.equal(audit.describeRecordSyncStatus({download:13}).label,"待同步");

// Same old ID, verified added cloud poster, and a second tab editing the
// browser during the original-download step. A later server delete occurring
// during the same step must not be resurrected from the first read either.
const prior={...first,id:"mobile-attachment",venue:"old",updatedAt:"2026-12-10T00:00:00Z"};
const added={...prior,id:prior.id,venue:"old",updatedAt:"2026-12-17T00:07:00Z",media:[{
  id:"attachment",recordId:prior.id,kind:"poster",src:"",storagePath:"fixture/event/poster",
  createdAt:"2026-12-17T00:05:00Z",updatedAt:"2026-12-17T00:05:00Z"}]};
for(const side of ["concurrent-local","server-tombstone","server-absence"]){
  const repo=new MemoryRepo([prior]),api=new MemoryCloud([added]),base=new MemoryBaselines();
  api.provider="secure-account";let originalChecks=0;
  api.prepareIncoming=async row=>{
    originalChecks++;
    if(side==="concurrent-local")await repo.upsert({...prior,venue:"unsent change"});
    if(side==="server-tombstone")api.updateFromOtherDevice({...added,deletedAt:"2026-12-17T00:09:00Z"});
    if(side==="server-absence")api.byId.delete(prior.id);
    return row;
  };
  const run=await sync.synchronizeRecords(repo,api,base,{newRecordPolicy:"both",webClock:Date.parse("2026-12-18T00:00:00Z")});
  assert.deepEqual([run.deferredIds,run.downloadedIds,run.uploadedIds,originalChecks],[[prior.id],[],[],1]);
  assert.equal((await repo.list())[0].venue,side==="concurrent-local"?"unsent change":"old");
  assert.equal(base.read(prior.id),undefined);
}
// Failure in the last cloud read cannot acknowledge the candidate or add a
// cloud-only sibling from an unverified download batch.
{
  const repo=new MemoryRepo([prior]),api=new MemoryCloud([added,{...first,id:"cloud-only"}]),base=new MemoryBaselines();
  api.provider="secure-account"; let calls=0;
  api.listForSync=async()=>{if(++calls===2)throw Error("V3_REMOTE_INVENTORY_INCOMPLETE");return api.list();};
  await assert.rejects(sync.synchronizeRecords(repo,api,base,{newRecordPolicy:"both",webClock:Date.parse("2026-12-18T00:00:00Z")}),/INVENTORY_INCOMPLETE/);
  assert.deepEqual(await repo.list(),[prior]);assert.equal(base.data.size,0);
}
