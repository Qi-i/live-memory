import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import ts from "typescript";
import {createHash} from "node:crypto";
const source=await readFile(new URL("../src/core/application/queuedConcertRepair.ts",import.meta.url),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const exports={};new Function("exports",js)(exports);
const run=exports.runQueuedConcertRepair;
const owner="10000000-0000-4000-8000-000000000001",id="20000000-0000-4000-8000-000000000001",lease="30000000-0000-4000-8000-000000000001";
const raw=JSON.stringify({schema:"live-memory-media-repair-v1",patches:[{recordId:"r1"},{recordId:"r2"}]});
const bytes=Buffer.from(raw,"utf8"),sha=createHash("sha256").update(bytes).digest("hex");
const desc={id,lease,sha256:sha,bytes:bytes.length,chunks:1,revisions:{r1:"5",r2:"6"},leaseMs:900000};
const plan={scope:owner,epoch:1,approvals:[{patch:{recordId:"r1"},serverRevision:"5"},{patch:{recordId:"r2"},serverRevision:"7"}],skipped:0};
const receipt={state:"attention",done:1,conflicts:1,pending:0};
function mock(overrides={}){
 const calls=[];
 const rpc=async args=>{
   assert.equal(args.p_expected_user,owner);calls.push(args.p_action);
   if(args.p_action==="claim")return "claim" in overrides?overrides.claim:desc;
   assert.equal(args.p_id,id);assert.equal(args.p_lease,lease);
   if(args.p_action==="chunk")return {part:0,body:overrides.chunk??bytes.toString("base64")};
   if(args.p_action==="finish")return overrides.finish??receipt;
   throw Error("unexpected");
 };
 return {rpc,calls};
}
let x=mock(),applied=0;
let result=await run(owner,x.rpc,()=>{},async text=>{assert.equal(text,raw);return plan;},async p=>{applied++;assert.deepEqual(p.approvals.map(a=>a.patch.recordId),["r1"]);});
assert.deepEqual(result,receipt);assert.equal(applied,1);assert.deepEqual(x.calls,["claim","chunk","finish"]);
x=mock({claim:null});assert.equal(await run(owner,x.rpc,()=>{},async()=>{throw Error("preview unexpected")},async()=>{}),null);
x=mock({chunk:Buffer.alloc(bytes.length,89).toString("base64"),finish:{state:"ready",done:0,conflicts:0,pending:2}});
result=await run(owner,x.rpc,()=>{},async()=>{throw Error("invalid data reached preview")},async()=>{assert.fail("invalid bytes reached apply")});assert.equal(result.diagnostic,"payload");
assert.deepEqual(x.calls,["claim","chunk","finish"]);
x=mock({finish:{state:"ready",done:1,conflicts:0,pending:1}});applied=0;
result=await run(owner,x.rpc,()=>{},async()=>plan,async()=>{applied++;throw Error("lost CAS reply")});
assert.equal(applied,1);assert.equal(result.done,1);assert.equal(result.diagnostic,"apply");assert.deepEqual(x.calls,["claim","chunk","finish"]);
x=mock({finish:{state:"ready",done:0,conflicts:0,pending:2}});
result=await run(owner,x.rpc,()=>{},async()=>{throw Error("private payload text must not escape")},async()=>assert.fail());assert.equal(result.diagnostic,"preview");assert.ok(!JSON.stringify(result).includes("private payload text"));
x=mock({finish:{state:"ready",done:0,conflicts:0,pending:2}});
result=await run(owner,x.rpc,()=>{},async()=>({...plan,approvals:[]}),async()=>assert.fail());assert.equal(result.diagnostic,"local-mismatch");
let switched=false;x=mock();await assert.rejects(run(owner,async a=>{const v=await x.rpc(a);if(a.p_action==="chunk")switched=true;return v},()=>{if(switched)throw Error("owner switched")},async()=>plan,async()=>assert.fail()),/owner switched/);
assert.deepEqual(x.calls,["claim","chunk"]);
x=mock({claim:{...desc,leaseMs:100}});await assert.rejects(run(owner,x.rpc,()=>{},async()=>plan,async()=>assert.fail()),/REPAIR_DESCRIPTOR/);
assert.deepEqual(x.calls,["claim"]);
x=mock({finish:{state:"complete",done:1,conflicts:1,pending:0}});await assert.rejects(run(owner,x.rpc,()=>{},async()=>plan,async()=>{}),/REPAIR_RECEIPT/);
console.log("Queued authenticated repair: exact hashes, pinned revision, no-op, lost reply reconciliation, scope/expiry guard and authoritative receipt.");

class FixtureStorage {
  data=new Map();
  get length(){return this.data.size;}
  key(i){return Array.from(this.data.keys())[i]??null;}
  getItem(k){return this.data.get(k)??null;}
  setItem(k,v){this.data.set(k,v);}
  removeItem(k){this.data.delete(k);}
}
const storage=new FixtureStorage();
let locked=false;
Object.defineProperty(globalThis,"sessionStorage",{configurable:true,value:storage});
Object.defineProperty(globalThis,"navigator",{configurable:true,value:{locks:{request:async(name,opts,cb)=>{
 assert.equal(name,"lm-repair:"+owner);assert.equal(opts.ifAvailable,true);
 if(locked)return cb(null);locked=true;try{return await cb({name});}finally{locked=false;}
}}}});
const fence="a".repeat(64),anotherFence="b".repeat(64);
const big=JSON.stringify({schema:"synthetic-fixture",padding:"x".repeat(8389282-JSON.stringify({schema:"synthetic-fixture",padding:""}).length)});
const bigBytes=Buffer.from(big);assert.equal(bigBytes.length,8389282);
const bigDesc={...desc,sha256:createHash("sha256").update(bigBytes).digest("hex"),bytes:bigBytes.length,chunks:33};
const bigReceipt={state:"complete",done:2,conflicts:0,pending:0};
function fixture({flakyPart=-1,badPart=-1,finishFail=false,interrupt=false}={}){
 const calls=[],counts=new Map();let active=0,max=0,interrupted=false,finishFailures=0;
 const rpc=async a=>{
  assert.equal(a.p_expected_user,owner);calls.push(a.p_action);
  if(a.p_action==="claim")return bigDesc;
  assert.equal(a.p_id,id);assert.equal(a.p_lease,lease);
  if(a.p_action==="finish"){if(finishFail&&finishFailures++===0)throw Error("lost finish reply");return bigReceipt;}
  assert.equal(a.p_action,"chunk");const i=a.p_part;counts.set(i,(counts.get(i)??0)+1);
  active++;max=Math.max(active,max);
  try{
   await new Promise(r=>setTimeout(r,30));
   if(flakyPart===i&&counts.get(i)===1)throw Error("temporary network");
   if(interrupt&&counts.size>=10)interrupted=true;
   const data=bigBytes.subarray(i*262144,(i+1)*262144);
   return {part:badPart===i?i+1:i,body:data.toString("base64")};
  }finally{active--;}
 };
 return {rpc,calls,counts,max:()=>max,guard:()=>{if(interrupted)throw Error("fixture navigation");}};
}
const verify=async text=>{assert.equal(text,big);return plan;};
let f=fixture(),writes=0,t0=performance.now();
await run(owner,f.rpc,()=>{},verify,async()=>{writes++;},fence);
const parallelMs=performance.now()-t0;
assert.equal(writes,1);assert.equal(f.max(),6);assert.equal(f.counts.size,33);assert.ok([...f.counts.values()].every(n=>n===1));assert.equal(storage.length,0);
const serialFixture=fixture();t0=performance.now();
for(let i=0;i<33;i++)await serialFixture.rpc({p_action:"chunk",p_expected_user:owner,p_id:id,p_lease:lease,p_part:i});
const serialMs=performance.now()-t0;
console.log("Synthetic 8,389,282 B / 33 chunks: serial "+Math.round(serialMs)+"ms, max-6 parallel "+Math.round(parallelMs)+"ms (30ms artificial RPC latency).");
f=fixture({flakyPart:10});await run(owner,f.rpc,()=>{},verify,async()=>{},fence);
assert.equal(f.counts.get(10),2);assert.ok([...f.counts.values()].every(n=>n<=2));
f=fixture({interrupt:true});
await assert.rejects(run(owner,f.rpc,f.guard,verify,async()=>assert.fail("navigation interrupted"),fence),/fixture navigation/);
assert.equal(f.calls.filter(x=>x==="claim").length,1);assert.equal(f.calls.filter(x=>x==="finish").length,0);
assert.equal(storage.length,1);const meta=JSON.parse(storage.getItem(storage.key(0)));assert.equal(meta.phase,"payload");assert.equal(meta.descriptor.sha256,bigDesc.sha256);
assert.ok(storage.getItem(storage.key(0)).length<2000);assert.ok(!storage.getItem(storage.key(0)).includes("padding"));
f=fixture();await run(owner,f.rpc,()=>{},verify,async()=>{},fence);assert.equal(f.calls.filter(x=>x==="claim").length,0);assert.equal(f.counts.size,33);assert.equal(storage.length,0);
f=fixture({finishFail:true});writes=0;await assert.rejects(run(owner,f.rpc,()=>{},verify,async()=>{writes++;},fence),/lost finish reply/);
assert.equal(writes,1);assert.equal(JSON.parse(storage.getItem(storage.key(0))).phase,"readback");
f=fixture();await run(owner,f.rpc,()=>{},async()=>assert.fail("no preview after CAS"),async()=>assert.fail("no repeat CAS"),fence);
assert.deepEqual(f.calls,["finish"]);assert.equal(storage.length,0);
f=fixture({interrupt:true});await assert.rejects(run(owner,f.rpc,f.guard,verify,async()=>assert.fail(),fence),/fixture navigation/);
f=fixture();await run(owner,f.rpc,()=>{},verify,async()=>{},anotherFence);assert.equal(f.calls.filter(x=>x==="claim").length,1);assert.equal(storage.length,0);
f=fixture({interrupt:true});await assert.rejects(run(owner,f.rpc,f.guard,verify,async()=>assert.fail(),fence),/fixture navigation/);
const k=storage.key(0),expired=JSON.parse(storage.getItem(k));expired.expiresAt=Date.now()-1;storage.setItem(k,JSON.stringify(expired));
f=fixture();await run(owner,f.rpc,()=>{},verify,async()=>{},fence);assert.equal(f.calls.filter(x=>x==="claim").length,1);assert.equal(storage.length,0);
f=fixture({badPart:15});let malformedWrites=0;const p=await run(owner,async a=>a.p_action==="finish"?{state:"ready",done:0,conflicts:0,pending:2}:f.rpc(a),()=>{},async()=>assert.fail(),async()=>{malformedWrites++;},fence);
assert.equal(p.diagnostic,"payload");assert.equal(malformedWrites,0);assert.equal(storage.length,0);
locked=true;f=fixture();assert.equal(await run(owner,f.rpc,()=>{},verify,async()=>assert.fail(),fence),null);assert.equal(f.calls.length,0);locked=false;
console.log("Resume fixture: same session reload retained lease; changed session/expired metadata claimed fresh, readback-only after CAS, bounded retry, malformed chunk, lock exclusion; no payload persistence.");

f=fixture();const failedCounts=new Map();const failingRpc=async a=>{
 if(a.p_action==="chunk"){failedCounts.set(a.p_part,(failedCounts.get(a.p_part)??0)+1);throw Error("network offline");}
 return f.rpc(a);
};
await assert.rejects(run(owner,failingRpc,()=>{},verify,async()=>assert.fail(),fence),/REPAIR_DOWNLOAD_UNAVAILABLE/);
assert.ok([...failedCounts.values()].every(n=>n<=3));assert.equal(f.calls.filter(x=>x==="finish").length,0);assert.equal(storage.length,1);
f=fixture();await run(owner,f.rpc,()=>{},verify,async()=>{},fence);assert.equal(f.calls.filter(x=>x==="claim").length,0);
f=fixture({finishFail:true});await assert.rejects(run(owner,f.rpc,()=>{},verify,async()=>{},fence),/lost finish reply/);
let reconciliationCalls=0;
const partial=await run(owner,async a=>{assert.equal(a.p_action,"finish");reconciliationCalls++;return {state:"ready",done:0,conflicts:0,pending:2};},()=>{},async()=>assert.fail(),async()=>assert.fail(),fence);
assert.deepEqual(partial,{state:"ready",done:0,conflicts:0,pending:2});assert.equal(reconciliationCalls,1);
class NoStorage extends FixtureStorage{setItem(){throw Error("privacy mode");}}
Object.defineProperty(globalThis,"sessionStorage",{configurable:true,value:new NoStorage()});
f=fixture();writes=0;await run(owner,f.rpc,()=>{},verify,async()=>{writes++;},fence);assert.equal(writes,1);
class ReadbackWriteFailure extends FixtureStorage{setItem(k,v){if(JSON.parse(v).phase==="readback")throw Error("quota");super.setItem(k,v);}}
const failingStorage=new ReadbackWriteFailure();Object.defineProperty(globalThis,"sessionStorage",{configurable:true,value:failingStorage});
f=fixture();writes=0;
const noApply=await run(owner,async a=>a.p_action==="finish"?{state:"ready",done:0,conflicts:0,pending:2}:f.rpc(a),()=>{},verify,async()=>{writes++;},fence);
assert.equal(writes,0);assert.equal(noApply.pending,2);assert.equal(noApply.diagnostic,"apply");assert.equal(failingStorage.length,0);
console.log("Offline bounded retries preserved claim; partial readback never reports complete; unavailable storage fallback and failed phase persistence never repeat writes.");
