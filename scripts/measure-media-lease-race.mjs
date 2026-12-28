// Synthetic two-page compatibility regression. Runs the real archive adapters in Edge,
// paused at the signed-URL read/write boundary. No Supabase/backend or real account.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const root=process.cwd(), baseline=process.argv[2], count=Number(process.env.LM_FIXTURE_COUNT||10000);
if(!Number.isInteger(count)||count<4||count>20000)throw Error('Use between 4 and 20k synthetic records');
const browser=await chromium.launch({headless:true,...(process.env.QIHUB_BROWSER_EXE?{executablePath:process.env.QIHUB_BROWSER_EXE}:{})});
try{
 const results=[];
 for(const [label,project] of [...(baseline?[['base',resolve(baseline)]]:[]),['candidate',root]]){
  const candidate=label==='candidate';
  const js=(await build({stdin:{contents:`
    import * as db from './src/storage.ts';
    ${candidate?"import {changedMediaLeases} from './src/mediaLeases.ts';":''}
    window.aud={db,finish:async(before,after,scope,epoch)=>{
     ${candidate?"return db.commitMediaLeases(changedMediaLeases(before,after),scope,epoch);":"await db.replaceAllRecords(after);return -1;"}
    }};
  `,resolveDir:project,loader:'ts'},bundle:true,write:false,format:'iife',platform:'browser',define:{'import.meta.env':'{}'}})).outputFiles[0].text;
  const ctx=await browser.newContext(), errors=[];
  await ctx.route('**/*',r=>new URL(r.request().url()).hostname==='archive.test'
    ?r.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>Archive regression</title>'}):r.abort());
  const make=async()=>{const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto('https://archive.test/');await page.addScriptTag({content:js});await page.evaluate(()=>window.aud.db.setStorageScope('owner-a'));return page;};
  const p=await make(),other=await make();
  await p.evaluate(async n=>{
   const db=window.aud.db,t='2026-01-01T00:00:00.000Z';
   const rows=Array.from({length:n},(_,i)=>({id:'s'+i,title:'fixture '+i,date:'2026-01-01',createdAt:t,updatedAt:t,
     media:i<3?[{id:'p'+i,src:'/fixture/old',source:'supabase',storagePath:'examples/'+i,recordId:'s'+i,createdAt:t,updatedAt:t}]:[]}));
   await db.replaceAllRecords(rows);window.before=await db.listRecords();window.epoch=db.currentStorageEpoch?.();
  },count);
  await other.evaluate(async()=>{
   const db=window.aud.db;
   const a=await db.linkedRecord('s0','owner-a');await db.saveRecord({...a,title:'edited on second tab'});
   const b=await db.linkedRecord('s1','owner-a');await db.saveRecord({...b,media:[{...b.media[0],storagePath:'examples/replacement',src:'/fixture/replacement'}]});
   await db.deleteRecord('s2');await db.saveRecord({...a,id:'new-record',title:'new-row',media:[]});
  });
  const observed=await p.evaluate(async({candidate})=>{
   const {db,finish}=window.aud, before=window.before;
   const next=before.map(r=>r.media.length?{...r,media:r.media.map(a=>({...a,src:'/fixture/renewed'}))}:r);
   const ops={get:0,put:0,clear:0};for(const k of Object.keys(ops)){const fn=IDBObjectStore.prototype[k];IDBObjectStore.prototype[k]=function(...args){ops[k]++;return fn.apply(this,args)};}
   const started=performance.now();const writes=await finish(before,next,'owner-a',window.epoch),elapsedMs=Math.round((performance.now()-started)*10)/10;
   const a=await db.listRecords(), map=Object.fromEntries(a.map(r=>[r.id,r]));
   let oldEpochRefused=null;
   const measured={...ops};
   if(candidate){
    const repeat=await finish(before,next,'owner-a',window.epoch);if(repeat!==0)throw Error('Duplicate lease reapplied');
    const after=a.map(row=>({...row,media:row.media.map(x=>({...x,src:'/fixture/third'}))}));
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...args){if(value.id==='s1')throw Error('Simulated local storage failure');return put.call(this,value,...args);};
    let failed=false;try{await finish(a,after,'owner-a',window.epoch);}catch{failed=true;}
    IDBObjectStore.prototype.put=put;
    if(!failed||(await db.linkedRecord('s0','owner-a')).media[0].src!=='/fixture/renewed')throw Error('Atomic rollback failed');
    db.setStorageScope('owner-b');db.setStorageScope('owner-a');try{await finish(before,next,'owner-a',window.epoch);oldEpochRefused=false;}catch{oldEpochRefused=true;}
   }
   return {writes,ops:measured,elapsedMs,rows:a.length,edited:map.s0.title==='edited on second tab',lease:map.s0.media[0].src==='/fixture/renewed',replacement:map.s1.media[0].src==='/fixture/replacement',deleted:!map.s2,created:!!map['new-record'],oldEpochRefused,repeatAndRollbackChecked:candidate};
  },{candidate});
  console.log(JSON.stringify({label,observation:observed}));
  assert.deepEqual(errors,[]);assert.equal(observed.rows,count);assert.equal(observed.lease,true);
  for(const key of ['edited','replacement','deleted','created'])assert.equal(observed[key],candidate,label+':'+key);
  if(candidate){assert.equal(observed.writes,1);assert.equal(observed.ops.clear,0);assert.equal(observed.ops.put,1);assert.equal(observed.ops.get,3);assert.equal(observed.oldEpochRefused,true);}
  else{assert.equal(observed.ops.clear,1);assert.equal(observed.ops.put,count);}
  results.push({label,...observed});await ctx.close();
 }
 console.log(JSON.stringify({fixture:count,device:'headless Edge; two pages; isolated, synthetic IndexedDB; no production',results},null,2));
}finally{await browser.close();}
