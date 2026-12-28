// Synthetic offline test. Real Edge IndexedDB and actual runtime/adapters. The
// PostgREST fixture implements the same select/eq/count/limit contract; no
// customer data, analytics, registered app origins or external network used.
import assert from "node:assert/strict";
import {chromium} from "playwright";
import {createServer} from "vite";
const vite=await createServer({configFile:false,base:"/live-memory/",logLevel:"error",server:{host:"127.0.0.1",port:5198,strictPort:true,hmr:false}});
let browser;
try{
 await vite.listen();const origin="http://127.0.0.1:5198";
 browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
 const page=await browser.newPage();await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.route("**/point-fixture.html",r=>r.fulfill({contentType:"text/html",body:"<html><title>private synthetic point-read test</title></html>"}));
 await page.goto(origin+"/live-memory/point-fixture.html");
 const result=await page.evaluate(async()=>{
   const M=name=>import("/live-memory/src/"+name+".ts");
   const [{IndexedDbRecordRepository},{IndexedDbRevisionLedger},{SupabaseV3RecordAdapter},{V3SyncRuntime},{setStorageScope,currentStorageScope},{blankRecord},{recordRevision},{reviewMigrationReadOnly}]=await Promise.all([
     M("infrastructure/indexedDb/recordRepository"),M("infrastructure/indexedDb/revisionLedger"),M("infrastructure/supabase/V3CloudRecordAdapter"),M("infrastructure/createV3SyncRuntime"),M("storage"),M("seeds"),M("core/sync/revision"),M("core/application/reviewMigrationReadOnly")]);
   const ensure=(ok,msg)=>{if(!ok)throw Error(msg);};
   const scope="00000000-0000-4000-8000-000000000001",other="00000000-0000-4000-8000-000000000002",id="concert-02500";
   setStorageScope(scope);
   let local=new IndexedDbRecordRepository(scope),ledger=await IndexedDbRevisionLedger.create(scope,"secure-account","synthetic-only");
   const rows=Array.from({length:10000},(_,i)=>({...blankRecord(),id:"concert-"+String(i).padStart(5,"0"),category:"concert",title:"Synthetic "+i,date:"2026-09-27",seat:"A-1",media:[]}));
   await local.insertMissingAtomic(rows);
   const cloud=rows.map(v=>({id:v.id,payload:v.id===id?{...v,title:"Different synthetic title",seat:"B-2"}:v,v3_revision:4}));
   let stat={get:0,getAll:0,rows:0,rpcWrites:0,requests:0},inject="",onPrep=async()=>{};
   for(const name of ["get","getAll"]){const orig=IDBObjectStore.prototype[name];IDBObjectStore.prototype[name]=function(...args){stat[name]++;return orig.apply(this,args);};}
   const client={from(t){ensure(t==="live_memory_v3_secure_records","wrong RLS table");return{select(cols,options){
     ensure(cols==="id,payload,v3_revision"&&options.count==="exact","wrong data projection");return{
       order:()=>({range:async(a,b)=>{const v=cloud.slice(a,b+1);stat.requests++;stat.rows+=v.length;return{data:v,count:cloud.length,error:null};}}),
       eq:(key,value)=>({limit:async n=>{ensure(key==="id"&&n===2,"unbounded point read");stat.requests++;
         const found=cloud.find(x=>x.id===value);let v=found?[found]:[];
         if(inject==="wrong")v=[cloud[0]];if(inject==="ambiguous")v=[cloud[0],cloud[0]];
         if(inject==="switch")setStorageScope(other);
         stat.rows+=v.length;
         return{data:v,count:inject==="incomplete"?3:v.length,error:null};
       }})};}};},
     rpc:async(fn)=>{if(fn!=="live_memory_v3_mode_account"){stat.rpcWrites++;throw Error("unexpected cloud write");}return{data:"v3",error:null};}
   };
   const remote=new SupabaseV3RecordAdapter(client,"secure-account","synthetic-only",scope,
     {assertScope(){},ensureOffline:async()=>{await onPrep();}},async()=>{ensure(currentStorageScope()===scope,"owner switched");});
   let runtime=new V3SyncRuntime(local,remote,ledger);
   const fresh=()=>({get:0,getAll:0,rows:0,rpcWrites:0,requests:0});
   let t=performance.now();const base=await ledger.snapshot();const oldRev=await reviewMigrationReadOnly(local,remote,{read:k=>base.get(k)},id,Date.now());
   const old={...stat,ms:Math.round((performance.now()-t)*10)/10};stat=fresh();t=performance.now();
   const opt=await runtime.review(id);const point={...stat,ms:Math.round((performance.now()-t)*10)/10};
   ensure(JSON.stringify(opt.items)===JSON.stringify(oldRev.items),"different review");
   ensure(old.rows===20000 && old.requests===40 && old.getAll>=2,"old full scan not observed");
   ensure(point.rows===1 && point.requests===1 && point.getAll===0 && point.get===2,"point path did not stay narrow");
   stat=fresh();const item=opt.items[0];await runtime.acceptRecordCloudVersion(item);
   const accept={...stat};ensure(accept.getAll===0&&accept.rows===2&&accept.rpcWrites===0,"accept did not stay exact");
   ensure((await local.byId(id)).title===cloud[2500].payload.title && (await local.byId("concert-00001")).title==="Synthetic 1","collateral change");
   const absence=await runtime.review("missing-record");ensure(absence.total===0,"absent result is not unchanged");
   for(const test of ["wrong","ambiguous","incomplete","switch"]){inject=test;let stopped=false;try{await runtime.review(id);}catch{stopped=true;}ensure(stopped,"unsafe point response "+test);setStorageScope(scope);}
   inject="";let expired=false;try{await local.byId(id);}catch{expired=true;}
   ensure(expired,"A/B/A reuse of the old repository was not refused");
   local=new IndexedDbRecordRepository(scope);ledger=await IndexedDbRevisionLedger.create(scope,"secure-account","synthetic-only");
   runtime=new V3SyncRuntime(local,remote,ledger);
   const target=await local.byId(id),alt={...target,title:"Other device"};
   cloud[2500]={id,payload:alt,v3_revision:5};
   const conflict=(await runtime.review(id)).items[0];onPrep=async()=>local.upsert({...target,title:"Intervening local edit"});
   let closed=false;try{await runtime.acceptRecordCloudVersion(conflict);}catch{closed=true;}
   ensure(closed&&(await local.byId(id)).title==="Intervening local edit","concurrent edit erased");
   const prior=await ledger.snapshotFor(id);ensure(prior.get(id)===await recordRevision(target,true),"failed update advanced baseline");
   return {fixtureRows:10000,old,point,accept,ambiguousAndAccountSwitch:"refused",interveningLocalEdit:"preserved",otherRows:"unmodified",externalCloud:"not contacted"};
 });
 console.log(JSON.stringify(result,null,2));
}finally{await browser?.close();await vite.close();}
