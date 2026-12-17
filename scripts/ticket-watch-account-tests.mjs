import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import ts from "typescript";

const moduleUrl = path => {
  const source=readFileSync(new URL("../src/"+path,import.meta.url),"utf8");
  const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
  return "data:text/javascript;base64,"+Buffer.from(path==="accountTicketWatch.ts"?code.replace('"./ticketWatch"',JSON.stringify(moduleUrl("ticketWatch.ts"))):code).toString("base64");
};
const {AccountTicketWatch}=await import(moduleUrl("accountTicketWatch.ts"));
const {emptyWatch}=await import(moduleUrl("ticketWatch.ts"));
const memory=new Map();
const storage={getItem:key=>memory.get(key)||null,setItem:(key,val)=>memory.set(key,val)};
const account=randomUUID(), another=randomUUID();
let active=account, network=true, lost=false, commits=0, swapAfterResponse=false, wrongReceipt=false;
const server=new Map();
const calls=[];
const list=()=>[...server.values()].sort((a,b)=>a.id.localeCompare(b.id));
const ok=data=>({data,error:null});
const fail=(code,message)=>({data:null,error:{code,message}});
async function rpc(method,args){
  calls.push({method,args});
  assert.ok(!JSON.stringify(args).includes("local-only-secret"));
  assert.equal(args.p_expected_user,active);
  if(!network) throw Error("fixture offline");
  if(method.endsWith("_list_v1")) {
    const payload=list().filter(row=>!args.p_after||row.id>args.p_after).slice(0,args.p_limit);
    if(swapAfterResponse)active=another;
    return ok(payload);
  }
  const prior=server.get(args.p_id);
  if(prior?.revision===args.p_revision)return ok([prior]);
  if((prior?.revision||null)!==args.p_expected_revision || prior?.payload===null)
    return fail("P0001","TICKET_WATCH_REVISION_CONFLICT");
  const payload=method.endsWith("_purchase_v1")
    ? {...prior.payload,archivedId:args.p_record.id}
    : args.p_payload;
  const row={id:args.p_id,revision:args.p_revision,payload};
  server.set(row.id,row);
  commits++;
  if(lost) throw Error("response lost after commit");
  if(wrongReceipt) return ok([{...row,revision:randomUUID()}]);
  return ok([row]);
}
function open(owner=account) {
  return new AccountTicketWatch(owner,storage,rpc,()=>{if(active!==owner)throw Error("account changed");},callback=>callback(),randomUUID);
}
const watch=open();
const record={...emptyWatch(),name:"合成演出",id:randomUUID(),revision:randomUUID(),assistance:"local-only-secret"};
await assert.rejects(watch.save(record.id,null,record),/请先读取/);
assert.equal(calls.length,0);
await watch.refresh();
await watch.save(record.id,null,record);
assert.equal(watch.items()[0].assistance,record.assistance);
const initialRevision=watch.state().queue[0].revision;
network=false;
await assert.rejects(watch.retry(),/offline/);
assert.equal(open().state().queue[0].revision,initialRevision);
network=true; lost=true;
await assert.rejects(watch.retry(),/response lost/);
assert.equal(commits,1);
assert.equal(open().state().queue[0].revision,initialRevision);
lost=false;
await open().retry();
assert.equal(commits,1);
assert.equal(watch.state().queue.length,0);
assert.equal(watch.items()[0].assistance,record.assistance);
assert.equal("assistance" in server.get(record.id).payload,false);
const edit={...watch.items()[0],name:"有冲突的本机改动",revision:randomUUID()};
await watch.save(edit.id,initialRevision,edit);
const external={...server.get(edit.id),revision:randomUUID(),payload:{...server.get(edit.id).payload,name:"另一个设备的改动"}};
server.set(edit.id,external);
await watch.retry();
assert.equal(watch.state().queue[0].conflict,true);
await watch.refresh();
assert.equal(watch.items()[0].name,external.payload.name);
assert.equal(watch.state().queue[0].payload.name,edit.name);
await watch.abandonConflict(edit.id);
assert.equal(watch.state().queue.length,0);
const item=watch.items()[0];
const purchase={id:"record-"+item.id,media:[],price:680,sourceChannel:"ctrip"};
await watch.purchase(item,purchase);
const purchaseRev=watch.state().queue[0].revision;
lost=true;
await assert.rejects(watch.retry(),/lost/);
assert.equal(open().state().queue[0].revision,purchaseRev);
lost=false;
await open().retry();
assert.equal(watch.items()[0].archivedId,purchase.id);
assert.equal(commits,2);
await watch.save(item.id,purchaseRev,null);
wrongReceipt=true;
await assert.rejects(watch.retry(),/回执不匹配/);
assert.equal(watch.state().queue.length,1);
wrongReceipt=false;
await open().retry();
assert.equal(watch.items().length,0);
assert.equal(server.get(item.id).payload,null);
assert.equal(commits,3);
await assert.rejects(watch.save(item.id,null,record),/变更/);

const rowsBefore=watch.state().rows;
for(let i=0;i<220;i++){
  const id=randomUUID();
  server.set(id,{id,revision:randomUUID(),payload:null});
}
await watch.refresh();
assert.equal(watch.state().rows.length,221);
assert.ok(calls.some(x=>x.args.p_after));
assert.equal(rowsBefore.length,1);
swapAfterResponse=true;
await assert.rejects(watch.refresh(),/account changed/);
assert.equal(open(another).items().length,0);
await assert.rejects(watch.save(record.id,null,record),/account changed/);
active=account;swapAfterResponse=false;
assert.equal(watch.state().rows.length,221);
console.log("Account ticket watch: offline outbox, replay, conflicts, archive receipt, notes, tombstones, account fence and pagination verified.");
