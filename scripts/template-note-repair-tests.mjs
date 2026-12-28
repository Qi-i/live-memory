import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

async function load(path,deps={},strict=true){
 const src=(await readFile(new URL(path,import.meta.url),'utf8')).replaceAll('import.meta.env.', '({}).');
 const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const out={};new Function('exports','require',js)(out,k=>{if(k in deps)return deps[k];if(!strict)return {};throw Error(k)});return out;
}
const rev=await load('../src/core/sync/revision.ts');
const rules=await load('../src/core/application/repairTemplateNotes.ts',{'../sync/revision':rev});
let scope='owner-a',epoch=1;
const {V3SyncRuntime}=await load('../src/infrastructure/createV3SyncRuntime.ts',{
 '../core/sync/revision':rev,'../core/application/repairTemplateNotes':rules,'../storage':{currentStorageScope:()=>scope,currentStorageEpoch:()=>epoch}
},false);
const copy=x=>structuredClone(x);
function setup(){
  scope='owner-a';
  const original={id:'festival-1',title:'音乐节',category:'festival',note:rules.festivalHelpNote,media:[],seat:'用户信息',date:'2026-06-01',artists:[],tags:[]};
  const rows=new Map([['festival-1',{record:copy(original),serverRevision:'1'}],['festival-2',{record:{...copy(original),id:'festival-2'},serverRevision:'2'}]]);
  const local=new Map([...rows.values()].map(e=>[e.record.id,copy(e.record)]));
  let writes=0,lose=false,tamper=false,auth=true;
  const remote={provider:'secure-account',writerMode:async()=>auth?'v3':'v2',listMetadataOnly:async()=>[...rows.values()].map(copy),
    compareAndSwapQiHubMetadata:async(r,old)=>{assert.equal(rows.get(r.id).serverRevision,old.serverRevision);
      writes++;let val={record:copy(r),serverRevision:String(Number(old.serverRevision)+1)};if(tamper)val.record.seat='changed';
      rows.set(r.id,val);if(lose){lose=false;throw Error('lost response')};return copy(val);}};
  const repo={scope,list:async()=>[...local.values()].map(copy),applyRemoteIfUnchanged:async(_,vs)=>{for(const v of vs)local.set(v.id,copy(v));return {acceptedIds:vs.map(v=>v.id)}}};
  const ledger={snapshot:async()=>new Map(),commitIfUnchanged:async()=>({deferredIds:[]})};
  return {rows,local,runtime:new V3SyncRuntime(repo,remote,ledger),ops:()=>writes,lost:()=>{lose=true},tamper:()=>{tamper=true},noauth:()=>{auth=false},localError:()=>{repo.applyRemoteIfUnchanged=async()=>{throw Error('quota')}}};
}
let s=setup();let plan=await s.runtime.previewFestivalNoteRepair();assert.equal(s.ops(),0);assert.equal(plan.fixes.length,2);
let out=await s.runtime.applyFestivalNoteRepair(plan);assert.deepEqual(out.map(v=>v.state),['verified','verified']);assert.equal(s.local.get('festival-1').seat,'用户信息');
assert.equal((await s.runtime.previewFestivalNoteRepair()).fixes.length,0);
await assert.rejects(s.runtime.applyFestivalNoteRepair(plan));assert.equal(s.ops(),2);
let undo=rules.reverseVerified(plan,out);assert.equal((await s.runtime.applyFestivalNoteRepair(undo))[0].state,'verified');assert.equal(s.rows.get('festival-1').record.note,rules.festivalHelpNote);
s=setup();plan=await s.runtime.previewFestivalNoteRepair();s.local.get('festival-2').seat='未同步修改';await assert.rejects(s.runtime.applyFestivalNoteRepair(plan));assert.equal(s.ops(),0);
s=setup();plan=await s.runtime.previewFestivalNoteRepair();s.rows.get('festival-2').serverRevision='3';await assert.rejects(s.runtime.applyFestivalNoteRepair(plan));assert.equal(s.ops(),0);
s=setup();plan=await s.runtime.previewFestivalNoteRepair();scope='owner-b';await assert.rejects(s.runtime.applyFestivalNoteRepair(plan));assert.equal(s.ops(),0);
s=setup();plan=await s.runtime.previewFestivalNoteRepair();epoch++;await assert.rejects(s.runtime.applyFestivalNoteRepair(plan));assert.equal(s.ops(),0);
s=setup();plan=await s.runtime.previewFestivalNoteRepair();s.lost();out=await s.runtime.applyFestivalNoteRepair(plan);assert.deepEqual(out.map(v=>v.state),['verified','conflict']);assert.equal(s.ops(),1);
s=setup();plan=await s.runtime.previewFestivalNoteRepair();s.tamper();out=await s.runtime.applyFestivalNoteRepair(plan);assert.equal(out[0].state,'unverified');assert.equal(rules.reverseVerified(plan,out).fixes.length,0);
s=setup();plan=await s.runtime.previewFestivalNoteRepair();s.localError();out=await s.runtime.applyFestivalNoteRepair(plan);assert.ok(out.every(r=>r.state==='verified'&&r.localSyncPending));assert.equal(s.ops(),2);
s=setup();s.noauth();await assert.rejects(s.runtime.previewFestivalNoteRepair());assert.equal(s.ops(),0);
s=setup();s.rows.get('festival-1').record.note+=' 个人记忆';s.rows.get('festival-2').record.category='concert';assert.equal((await s.runtime.previewFestivalNoteRepair()).fixes.length,0);
s=setup();s.rows.get('festival-2').record.deletedAt='2026-01-01';assert.equal((await s.runtime.previewFestivalNoteRepair()).fixes.length,1);
s=setup();for(const [id,row] of s.rows){row.record.category='concert';row.record.note=id==='festival-1'?rules.screenshotHelpNote:rules.screenshotHelpNote+'私人附言';s.local.set(id,copy(row.record));}
plan=await s.runtime.previewFestivalNoteRepair();assert.equal(plan.fixes.length,1);assert.equal((await s.runtime.applyFestivalNoteRepair(plan))[0].state,'verified');assert.equal(s.rows.get('festival-1').record.note,'');assert.ok(s.rows.get('festival-2').record.note.endsWith('私人附言'));
console.log('PASS: read-only preview, verified batch + protected data, idempotence, rollback, local divergence, stale CAS, cross-owner, lost reply, changed protected data, inactive writer, mixed/private note, tombstone');
