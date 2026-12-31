import type {MediaRepairPlan} from "./concertMediaRepair";

type QueuedPlan=MediaRepairPlan&{scope:string;epoch:number};
type QueueRpc=(args:{p_action:string;p_expected_user:string;p_id?:string;p_lease?:string;p_part?:number})=>Promise<unknown>;
type Descriptor={id:string;lease:string;sha256:string;bytes:number;chunks:number;revisions:Record<string,string>;leaseMs:number};
export type QueueReceipt={state:"ready"|"complete"|"attention";done:number;conflicts:number;pending:number;diagnostic?:"payload"|"preview"|"apply"|"local-mismatch"};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isInt=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=min&&v<=max;
function checkedDescriptor(x:unknown):Descriptor{
 if(!x||typeof x!=="object")throw Error("REPAIR_DESCRIPTOR");
 const d=x as Descriptor;
 if(!uuid.test(d.id)||!uuid.test(d.lease)||!(/^[0-9a-f]{64}$/).test(d.sha256)||
    !isInt(d.bytes,1,48*1024*1024)||!isInt(d.chunks,1,192)||d.chunks!==Math.ceil(d.bytes/262144)||
    !isInt(d.leaseMs,5000,900000)||!d.revisions||typeof d.revisions!=="object"||Array.isArray(d.revisions)||
    Object.keys(d.revisions).length<1||Object.keys(d.revisions).length>80||
    Object.values(d.revisions).some(v=>typeof v!=="string"||!(/^[1-9][0-9]*$/).test(v)))throw Error("REPAIR_DESCRIPTOR");
 return d;
}
export async function runQueuedConcertRepair(owner:string,rpc:QueueRpc,guard:()=>void,
 preview:(raw:string)=>Promise<QueuedPlan>,apply:(plan:QueuedPlan,leaseGuard:()=>void)=>Promise<unknown>):Promise<QueueReceipt|null>{
 guard();if(!uuid.test(owner))throw Error("REPAIR_OWNER");
 const started=performance.now();
 const claimed=await rpc({p_action:"claim",p_expected_user:owner});guard();
 if(claimed===null)return null;
 const d=checkedDescriptor(claimed),deadline=started+d.leaseMs-1500;
 const check=()=>{guard();if(performance.now()>=deadline)throw Error("REPAIR_LEASE_EXPIRED");};
 const command=(p_action:string,p_part?:number)=>rpc({p_action,p_expected_user:owner,p_id:d.id,p_lease:d.lease,...(p_part===undefined?{}:{p_part})});
 let phase:NonNullable<QueueReceipt["diagnostic"]>="payload";
 let diagnostic:QueueReceipt["diagnostic"];
 try{
   check();const bytes=new Uint8Array(d.bytes);let offset=0;
   for(let i=0;i<d.chunks;i++){
     check();const x=await command("chunk",i) as {part:number;body:string};check();
     if(!x||x.part!==i||typeof x.body!=="string"||x.body.length>349528)throw Error("REPAIR_CHUNK");
     const b=atob(x.body),expected=Math.min(262144,d.bytes-offset);
     if(b.length!==expected)throw Error("REPAIR_CHUNK_LENGTH");
     for(let j=0;j<b.length;j++)bytes[offset+j]=b.charCodeAt(j);offset+=b.length;
   }
   const hash=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(x=>x.toString(16).padStart(2,"0")).join("");
   check();if(hash!==d.sha256||offset!==d.bytes)throw Error("REPAIR_PAYLOAD_HASH");
   const raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
   phase="preview";const plan=await preview(raw);check();
   // A staged repair cannot overwrite a newer revision, even if its visible
   // title/date happen to match. Readback distinguishes already-correct items.
   const eligible=plan.approvals.filter(x=>Object.prototype.hasOwnProperty.call(d.revisions,x.patch.recordId)&&d.revisions[x.patch.recordId]===x.serverRevision);
   phase="apply";if(eligible.length)await apply({...plan,approvals:eligible},check);
   else diagnostic="local-mismatch";
 }catch(error){
   // A lost CAS reply is never repeated within this lease. The authoritative
   // finish read reconciles committed fields, then allows only bounded retries.
   check();diagnostic=phase;
 }
 check();
 const receipt=await command("finish") as QueueReceipt;guard();
 if(!receipt||!["ready","complete","attention"].includes(receipt.state)||!isInt(receipt.done,0,80)||!isInt(receipt.conflicts,0,80)||!isInt(receipt.pending,0,80)||
    receipt.done+receipt.conflicts+receipt.pending!==Object.keys(d.revisions).length||
    (receipt.state==="complete"&&(receipt.conflicts!==0||receipt.pending!==0)))throw Error("REPAIR_RECEIPT");
 return diagnostic&&receipt.pending?{...receipt,diagnostic}:receipt;
}
