// Real Edge, real scoped IndexedDB and actual V3 runtime / immutable-image
// transport. Every record and byte is synthetic; production origins blocked.
import {chromium} from "playwright";
import {createServer} from "vite";
const port=5192,origin="http://127.0.0.1:"+port;
const vite=await createServer({configFile:false,base:"/live-memory/",logLevel:"error",server:{host:"127.0.0.1",port,strictPort:true,hmr:false}});
let browser;
try {
  await vite.listen();
  browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
  const p=await browser.newPage();let external=0;
  await p.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():(external++,r.abort()));
  await p.route("**/proof-fixture.html",r=>r.fulfill({contentType:"text/html",body:"<html><title>synthetic proof</title></html>"}));
  await p.goto(origin+"/live-memory/proof-fixture.html");
  const result=await p.evaluate(async()=>{
    const M=n=>import("/live-memory/src/"+n+".ts");
    const [{IndexedDbRecordRepository},{IndexedDbRevisionLedger},{SupabaseV3RecordAdapter},{SupabaseV3AccountMediaTransport},
      {V3SyncRuntime},{setStorageScope,currentStorageScope},{blankRecord},rev,proof,cache,recovery]=await Promise.all([
      M("infrastructure/indexedDb/recordRepository"),M("infrastructure/indexedDb/revisionLedger"),M("infrastructure/supabase/V3CloudRecordAdapter"),
      M("infrastructure/supabase/V3AuthenticatedMediaTransport"),M("infrastructure/createV3SyncRuntime"),M("storage"),M("seeds"),
      M("core/sync/revision"),M("core/application/verifyUnbasedMedia"),M("mediaCache"),M("infrastructure/indexedDb/historyRecoveryBackup")]);
    const ensure=(v,m)=>{if(!v)throw Error(m)};
    const owner="00000000-0000-4000-8000-000000000001",other="00000000-0000-4000-8000-000000000002";
    setStorageScope(owner);
    cache.setMediaCacheScope(owner);
    let local=new IndexedDbRecordRepository(owner),ledger=await IndexedDbRevisionLedger.create(owner,"secure-account","proof-fixture");
    const id="fixture-plot",record={...blankRecord(),id,title:"Synthetic media",date:"2026-01-01",mediaTombstones:[]};
    const b=label=>new Blob([label],{type:"image/png"}),encode=label=>"data:image/png;base64,"+btoa(label);
    const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),n=>n.toString(16).padStart(2,"0")).join("");
    const a=(id,label,extra={})=>({id,recordId:record.id,kind:id==="poster"?"poster":"seatMap",title:id,src:encode(label),createdAt:record.createdAt,updatedAt:record.updatedAt,...extra});
    const blobs=new Map();
    async function cloudAsset(id,label,extra={}){
      const path=owner+"/v3/"+await sha(record.id)+"/"+await sha(id)+"/"+await sha(label)+".png";
      blobs.set(path,b(label));return a(id,label,{src:"",storagePath:path,source:"supabase",size:label.length,mimeType:"image/png",...extra});
    }
    const poster=await cloudAsset("poster","same photo bytes"),seat=await cloudAsset("seat","same seat map");
    const lo={...record,media:[a("poster","same photo bytes"),a("seat","same seat map")]};
    const rem={...record,media:[seat,poster]};let row={id,payload:rem,v3_revision:1};
    const filler=Array.from({length:2000},(_,i)=>({...blankRecord(),id:"filler-"+i,title:"Unrelated synthetic "+i,media:[]}));
    await local.insertMissingAtomic([...filler,lo]);
    let getAll=0,point=0,download=0,writes=0,uploads=0,tweak="",allowWrites=false;
    let originalGetAll=IDBObjectStore.prototype.getAll;IDBObjectStore.prototype.getAll=function(...args){getAll++;return originalGetAll.apply(this,args)};
    const storage={from(bucket){ensure(bucket==="echo-v3-media-staging","wrong bucket");return {
      download:async path=>{download++;
        if(tweak==="local"){tweak="";await local.upsert({...lo,note:"Intervening edit"});}
        if(tweak==="owner"){tweak="";setStorageScope(other);setStorageScope(owner);}
        if(tweak==="cloud"){tweak="";row={...row,v3_revision:row.v3_revision+1};}
        return {data:blobs.get(path),error:blobs.has(path)?null:{message:"missing original"}};
      },
      upload:async(path,blob)=>{if(!allowWrites)throw Error("unexpected upload");uploads++;blobs.set(path,blob);return {data:{},error:null};},
      createSignedUrl:async path=>{if(!allowWrites)throw Error("unexpected signed display URL");return{data:{signedUrl:"https://fixture.invalid/storage/v1/object/sign/echo-v3-media-staging/"+path+"?token=synthetic"},error:null};},
    };}};
    const client={storage,from(table){ensure(table==="live_memory_v3_secure_records","wrong owner table");return {
      select(cols,cfg){ensure(cols==="id,payload,v3_revision"&&cfg.count==="exact","wrong projection");return{
        eq(key,value){ensure(key==="id"&&value===id,"unrelated record read");return{limit:async n=>{ensure(n===2,"unbounded query");point++;return{data:[structuredClone(row)],count:1,error:null};}};}
      };}
    };},rpc:async(fn,args)=>{
      if(fn==="live_memory_v3_mode_account")return{data:"v3",error:null};
      if(!allowWrites||fn!=="live_memory_v3_cas_secure_account")throw Error("unexpected CAS");
      ensure(args.p_id===id&&args.p_expected_user===owner&&args.p_expected_revision===row.v3_revision,"wrong CAS claim");
      writes++;row={id,payload:structuredClone(args.p_payload),v3_revision:row.v3_revision+1};return{data:structuredClone(row),error:null};
    }};
    const guard=()=>ensure(currentStorageScope()===owner,"owner changed");
    const transport=new SupabaseV3AccountMediaTransport(client,owner,guard,
      async asset=>{if(!allowWrites||!asset.src.startsWith("data:"))throw Error("unexpected display cache");return asset.src;},
      cache.persistVerifiedOfflineMedia,cache.hasVerifiedOfflineMedia);
    const adapter=new SupabaseV3RecordAdapter(client,"secure-account","proof-fixture",owner,transport,async()=>guard());
    let runtime=new V3SyncRuntime(local,adapter,ledger);
    const it=async()=>({id,title:record.title,action:"unbased-divergence",evidence:"media",localPresent:true,remotePresent:true,
      differingFields:["media"],localRevision:await rev.recordRevision(await local.byId(id)),remoteRevision:await rev.recordRevision(row.payload)});
    let item=await it(),prior=await local.byId(id),t=performance.now();
    const equal=await runtime.previewUnbasedMedia(item);
    ensure(equal.state==="verified"&&equal.shared===2&&equal.cloudPreservesAll,"same bytes rejected");
    ensure(getAll===0&&point===2&&download===2&&writes===0,"proof not bounded read-only");
    ensure(await rev.recordRevision(await local.byId(id))===await rev.recordRevision(prior),"proof changed local");
    ensure(!(await ledger.snapshotFor(id)).has(id),"proof wrote baseline");
    const equalStats={durationMs:Math.round((performance.now()-t)*10)/10,point,download,getAll,writes};
    const localExtra=a("local-only","different retained");
    const cloudExtra=await cloudAsset("cloud-only","another retained");
    const halfA={...lo,media:[lo.media[0],localExtra]},halfB={...rem,media:[poster,cloudExtra]};
    await local.upsert(halfA);row={...row,payload:halfB};item=await it();
    const complement=await runtime.previewUnbasedMedia(item);
    ensure(complement.state==="verified"&&complement.localOnly===1&&complement.cloudOnly===1&&!complement.cloudPreservesAll,"complement lost");
    const plan=await proof.verifyUnbasedMedia(halfA,halfB,proof.readInlineOriginal,a=>transport.readVerifiedOriginal(a),guard);
    ensure(plan.proposed?.media.map(a=>a.id).join(",")==="poster,cloud-only,local-only","union does not retain both originals");
    await local.upsert({...lo,media:[a("poster","different"),lo.media[1]]});row={...row,payload:rem};
    const mismatch=await runtime.previewUnbasedMedia(await it());
    ensure(mismatch.state==="unverified"&&mismatch.reason==="bytes","different image erased");
    await local.upsert({...lo,media:[a("poster","same",{src:"https://example.invalid/unverified"}),lo.media[1]]});
    ensure((await runtime.previewUnbasedMedia(await it())).state==="unverified","mutable URL used as proof");
    await local.upsert(lo);item=await it();tweak="cloud";
    let rejected=false;try{await runtime.previewUnbasedMedia(item)}catch{rejected=true;}ensure(rejected,"new revision accepted");
    item=await it();tweak="local";rejected=false;try{await runtime.previewUnbasedMedia(item)}catch{rejected=true;}ensure(rejected,"intervening edit accepted");
    ensure((await local.byId(id)).note==="Intervening edit","intervening edit erased");
    await local.upsert(lo);item=await it();tweak="owner";rejected=false;try{await runtime.previewUnbasedMedia(item)}catch{rejected=true;}ensure(rejected,"A/B/A owner epoch accepted");
    ensure(writes===0&&uploads===0&&getAll===0,"proof wrote data or scanned unrelated inventory");
    // Restore objects after A/B/A invalidates the first owner's view.
    local=new IndexedDbRecordRepository(owner);ledger=await IndexedDbRevisionLedger.create(owner,"secure-account","proof-fixture");
    runtime=new V3SyncRuntime(local,adapter,ledger);
    const oldInline={...lo,media:[{...lo.media[0],storagePath:poster.storagePath},lo.media[1]]};
    const newInline={...oldInline,media:[{...oldInline.media[0],src:encode("intervening bytes")},oldInline.media[1]]};
    await local.upsert(oldInline);const existing=await local.byId(id);
    await local.upsert(newInline);ensure(await rev.recordRevision(existing)===await rev.recordRevision(await local.byId(id)),"fixture did not exercise transport omission");
    rejected=false;try{await local.saveExactIfUnchanged(lo,existing)}catch{rejected=true;}ensure(rejected,"atomic exact CAS lost a changed inline original");
    await local.upsert(halfA);row={...row,payload:halfB};
    const mergeItem=await it(),review=await runtime.previewUnbasedMedia(mergeItem);
    ensure(review.state==="verified"&&review.proofToken,"missing reviewed merge token");
    rejected=false;try{await runtime.mergeVerifiedUnbasedMedia(mergeItem,"unapproved")}catch{rejected=true;}ensure(rejected&&writes===0,"unreviewed merge was written");
    allowWrites=true;await runtime.mergeVerifiedUnbasedMedia(mergeItem,review.proofToken);
    const saved=await local.byId(id),backup=await recovery.latestHistoryRecoveryBackup(owner);
    ensure(writes===1&&uploads===1&&row.payload.media.map(a=>a.id).join(",")==="poster,cloud-only,local-only","union CAS or upload wrong");
    ensure(await rev.recordRevision(saved)===await rev.recordRevision(row.payload),"local readback not equivalent");
    ensure((await ledger.snapshotFor(id)).get(id)===await rev.recordRevision(saved),"baseline not acknowledged");
    ensure(backup?.records[0]?.media.map(a=>a.id).join(",")==="poster,local-only","exact original local variant not backed up");
    ensure(getAll===0,"merge scanned unrelated archive");
    // Exercise the real normal synchronize entry, not the UI proof buttons.
    const autoLedger=await IndexedDbRevisionLedger.create(owner,"secure-account","auto-fixture");
    const autoAdapter=new SupabaseV3RecordAdapter(client,"secure-account","auto-fixture",owner,transport,async()=>guard());
    autoAdapter.listForSync=async()=>[{record:structuredClone(row.payload),serverRevision:String(row.v3_revision)}];
    const autoRuntime=new V3SyncRuntime(local,autoAdapter,autoLedger);
    await local.upsert({...lo,media:[a("poster","different"),lo.media[1]]});
    row={...row,payload:rem};const priorWrites=writes;
    let regular=await autoRuntime.synchronize({v2AutoSyncDisabled:true});
    ensure(regular.reviews.length===1&&writes===priorWrites&&!(await autoLedger.snapshotFor(id)).has(id),"normal sync overwrote a different original");
    await local.upsert(halfA);row={...row,payload:halfB};
    regular=await autoRuntime.synchronize({v2AutoSyncDisabled:true});
    ensure(!regular.reviews.length&&regular.uploadedIds.includes(id)&&regular.downloadedIds.includes(id),"normal sync failed lossless reconciliation");
    ensure(writes===priorWrites+1&&row.payload.media.length===3&&
      (await autoLedger.snapshotFor(id)).get(id)===await rev.recordRevision(await local.byId(id)),"normal sync lacks verified union/baseline");
    const after=await autoRuntime.synchronize({v2AutoSyncDisabled:true});
    ensure(!after.reviews.length&&!after.uploadedIds.length&&writes===priorWrites+1,"normal sync retried a successful union");
    return {syntheticRows:2001,equal:equalStats,preview:complement.state,complementaryOriginals:[complement.localOnly,complement.cloudOnly],
      planBothOriginalsPreserved:true,differentOrUnavailable:"refused",staleLocalCloudOwner:"refused",exactInlineCAS:"refused",
      previewRpcWrites:0,confirmedUnion:{rpcWrites:writes,uploads,retainedMedia:row.payload.media.length,backup:true,readback:true},unrelatedGetAll:getAll,normalSyncVerified:true};
  });
  if(external)throw Error("External network attempted");
  console.log(JSON.stringify({...result,externalRequests:external},null,2));
}finally{await browser?.close();await vite.close();}
