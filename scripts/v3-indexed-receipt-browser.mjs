// Real Edge / IndexedDB, synthetic rows and cloud envelopes only. No owner
// credentials, real archives, remote services or production mutations.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const bundle=(await build({stdin:{contents:`
import React from 'react';import {createRoot} from 'react-dom/client';
import {setStorageScope,currentStorageEpoch} from './src/storage';
import {IndexedDbRecordRepository as Repo} from './src/infrastructure/indexedDb/recordRepository';
import {IndexedDbRevisionLedger} from './src/infrastructure/indexedDb/revisionLedger';
import {FestivalNoteRepairCard} from './src/ui/real/FestivalNoteRepairCard';
import {keepNoteRepairSession} from './src/ui/real/noteRepairUiSession';
import {V3SyncRuntime} from './src/infrastructure/createV3SyncRuntime';
import {festivalHelpNote} from './src/core/application/repairTemplateNotes';
 setStorageScope('fixture-owner');const repo=new Repo('fixture-owner');
 window.fixture={repo,setStorageScope,ledger:()=>IndexedDbRevisionLedger.create('fixture-owner','secure-account','synthetic-source'),setup:async n=>{
 const records=Array.from({length:n},(_,i)=>({id:'case-'+i,title:'Synthetic '+i,date:'2026-01-01',category:'festival',
  createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z',media:[],artists:[],tags:[],
  ...(i===0||i===1?{note:festivalHelpNote}:{note:'my seat'})}));
 await repo.insertMissingAtomic(records);return (await repo.list()).length;
},ui:async()=>{
 const rows=new Map((await repo.list()).slice(0,0)); for(const id of ['case-0','case-1','case-2']){
 const r=await repo.readCurrentForUpload(id); if(!r)throw Error('fixture');rows.set(id,{record:r,serverRevision:'1'});}
 let writes=0;const cloud={provider:'secure-account',writerMode:async()=> 'v3',listMetadataOnly:async()=>Array.from(rows.values()).map(x=>structuredClone(x)),
 compareAndSwapQiHubMetadata:async(next,prior)=>{if(rows.get(next.id)?.serverRevision!==prior.serverRevision)throw Error('conflict');writes++;const result={record:structuredClone(next),serverRevision:String(Number(prior.serverRevision)+1)};rows.set(next.id,result);return structuredClone(result);}};
 const ledger={snapshot:async()=>new Map(),commitIfUnchanged:async()=>({deferredIds:[]})};
 const runtime=new V3SyncRuntime(repo,cloud,ledger);
 window.verified=()=>({writes,notes:[...rows.values()].map(r=>[r.record.id,r.record.note]),revisions:[...rows.values()].map(r=>r.serverRevision)});
 const root=createRoot(document.getElementById('ui'));
 let session=keepNoteRepairSession(null,'fixture-owner',currentStorageEpoch());
 session.update({open:true});
 const nextFrame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
 const render=()=>root.render(React.createElement('details',{open:session.getSnapshot().open,
  onToggle:e=>{if(e.currentTarget.isConnected)session.update({open:e.currentTarget.open})}},
  React.createElement('summary',{},'Owner note repair'),
  React.createElement(FestivalNoteRepairCard,{session,preview:()=>runtime.previewFestivalNoteRepair(),apply:async p=>{
   const result=await runtime.applyFestivalNoteRepair(p);
   // Real workspace refresh unmounts before the old card receives its reply.
   root.render(React.createElement('p',{},'Reloading owner archive'));
   await nextFrame();render();await nextFrame();
   return result;
 }})));
 window.retireNoteOwner=()=>{
   const previous=session;session=keepNoteRepairSession(session,'other',currentStorageEpoch()+1);
   previous.update({info:'This private receipt must not reappear'});
   session.update({open:true});
   render();
 };
 render();
}};
`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',define:{'import.meta.env':'{}'}})).outputFiles[0].text;
const browser=await chromium.launch({headless:true,...(process.env.QIHUB_BROWSER_EXE?{executablePath:process.env.QIHUB_BROWSER_EXE}:{})});
try{
 const c=await browser.newContext(),errors=[];
 await c.route('**/*',r=>new URL(r.request().url()).hostname==='receipt.test'?r.fulfill({contentType:'text/html',body:'<!doctype html><div id="ui"></div>'}):r.abort());
 const make=async()=>{const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto('https://receipt.test/');await p.addScriptTag({content:bundle});return p;};
 const a=await make(),b=await make();assert.equal(await a.evaluate(()=>window.fixture.setup(2000)),2000);
 const proof=await a.evaluate(async()=>{
   const {repo}=window.fixture, ops={get:0,getAll:0,put:0};
   for(const k in ops){const original=IDBObjectStore.prototype[k];IDBObjectStore.prototype[k]=function(...args){ops[k]++;return original.apply(this,args);};}
   const baseline=await repo.list(); const cases=baseline.filter(r=>Number(r.id.slice(5))>=10&&Number(r.id.slice(5))<22);
   for(const k in ops)ops[k]=0;let start=performance.now();
   for(const r of cases){const current=(await repo.list()).find(x=>x.id===r.id);
     await repo.applyRemoteIfUnchanged(baseline,[{...current,note:'baseline changed'}],{includeMedia:true});}
   const previous={...ops,ms:performance.now()-start};
   const newer=baseline.filter(r=>Number(r.id.slice(5))>=30&&Number(r.id.slice(5))<42);
   for(const k in ops)ops[k]=0;start=performance.now();for(const r of newer){
     const current=await repo.readCurrentForUpload(r.id);
     if(!await repo.applyUploadReceipt(current,{...current,note:'receipt changed'},true))throw Error('not accepted');}
   const indexed={...ops,ms:performance.now()-start};
   window.prior=await repo.readCurrentForUpload('case-100');
   return {previous,indexed};
 });assert.equal(proof.previous.getAll,24);assert.equal(proof.indexed.getAll,0);assert.equal(proof.indexed.get,24);assert.equal(proof.indexed.put,12);
 await b.evaluate(async()=>{const {repo}=window.fixture;const row=await repo.readCurrentForUpload('case-100');await repo.saveIfUnchanged({...row,note:'Second tab owner edit'},row);});
 assert.equal(await a.evaluate(async()=>window.fixture.repo.applyUploadReceipt(window.prior,{...window.prior,note:'Stale reply'},true)),false);
 assert.equal(await a.evaluate(async()=>(await window.fixture.repo.readCurrentForUpload('case-100')).note),'Second tab owner edit');
 await a.evaluate(()=>window.fixture.ui());
 await a.getByRole('button',{name:'预览重复的功能说明'}).click();
 await a.getByRole('checkbox',{name:'Synthetic 0'}).waitFor();
 assert.equal((await a.evaluate(()=>window.verified())).writes,0);
 await a.getByRole('checkbox',{name:'Synthetic 1'}).uncheck();
 await a.getByRole('button',{name:'清理选中的 1 条'}).click();
 await a.waitForFunction(()=>!document.querySelector('button:disabled')&&window.verified().writes===1,{},{timeout:5000}).catch(async()=>{throw Error(JSON.stringify({status:await a.getByRole('status').textContent(),verified:await a.evaluate(()=>window.verified())}));});
 assert.match(await a.getByRole('status').textContent(),/1 \/ 1/);
 assert.equal(await a.locator('details').evaluate(e=>e.open),true);
 const ok=await a.evaluate(()=>window.verified());assert.equal(ok.writes,1);assert.equal(ok.notes.find(x=>x[0]==='case-0')[1],'');assert.equal(ok.notes.find(x=>x[0]==='case-2')[1],'my seat');
 await a.getByRole('button',{name:'撤销本轮清理'}).click();
 await a.waitForFunction(()=>!document.querySelector('button:disabled')&&window.verified().writes===2,{},{timeout:5000}).catch(async()=>{throw Error(JSON.stringify({status:await a.getByRole('status').textContent(),verified:await a.evaluate(()=>window.verified())}));});
 assert.match(await a.getByRole('status').textContent(),/1 \/ 1/);
 const undone=await a.evaluate(()=>window.verified());assert.equal(undone.writes,2);
 assert.equal(undone.notes.find(x=>x[0]==='case-0')[1],undone.notes.find(x=>x[0]==='case-1')[1]);
 await a.evaluate(()=>window.retireNoteOwner());
 await a.getByRole('button',{name:'预览重复的功能说明'}).waitFor();
 assert.equal(await a.getByRole('status').count(),0);
 assert.equal(await a.getByRole('button',{name:'撤销本轮清理'}).count(),0);
 const denied=await a.evaluate(async()=>{const ledger=await window.fixture.ledger(); const b=await ledger.snapshot();
  window.fixture.setStorageScope('other');window.fixture.setStorageScope('fixture-owner');
  let r=false,l=false;try{await window.fixture.repo.readCurrentForUpload('case-0')}catch{r=true}
  try{await ledger.commitIfUnchanged(b,[{id:'case-0',revision:'a'.repeat(64)}])}catch{l=true}
  return r&&l;});assert.equal(denied,true);
 assert.deepEqual(errors,[]);console.log(JSON.stringify({fixture:2000,changes:12,previous:proof.previous,indexed:proof.indexed,concurrentEditPreserved:true,oldAccountEpochRefused:true,ui:{previewOnly:true,manualSelection:true,verifiedCloudReceipt:true,rollback:true,personalNotePreserved:true,retainedThroughRealReactUnmountAndRemount:true,closedOverOldOwnerReceiptRefused:true}},null,2));
}finally{await browser.close();}
