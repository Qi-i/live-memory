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

// Resume metadata is tab-local, bound to the verified Auth session; never
// persist payload/image bytes. Without Web Locks or session storage safely use
// the ordinary single lease path. A refreshed writer only reconciles readback.
type Resume={descriptor:Descriptor;expiresAt:number;phase:"payload"|"readback"};
const chunkBytes=262144, concurrency=6;
function readResume(storage:Storage,key:string):Resume|null{
 try{
   const raw=storage.getItem(key);if(!raw)return null;
   const x=JSON.parse(raw) as Resume;
   const descriptor=checkedDescriptor(x.descriptor);
   if(!Number.isFinite(x.expiresAt)||x.expiresAt<=Date.now()||x.expiresAt>Date.now()+descriptor.leaseMs||
      !["payload","readback"].includes(x.phase)){storage.removeItem(key);return null;}
   return {descriptor,expiresAt:x.expiresAt,phase:x.phase};
 }catch{try{storage.removeItem(key);}catch{}return null;}
}
async function fetchPayload(d:Descriptor,command:(action:string,part?:number)=>Promise<unknown>,
 check:()=>void):Promise<Uint8Array<ArrayBuffer>>{
 const bytes=new Uint8Array(d.bytes);let next=0,failed=false,reason:unknown;
 const work=async()=>{
   while(!failed){
     const i=next++;if(i>=d.chunks)return;
     try{
       let raw:unknown;
       for(let attempt=0;;attempt++){
         check();if(failed)return;
         try{raw=await command("chunk",i);break;}
         catch(error){
           check();if(failed)return;if(attempt>=2)throw Error("REPAIR_DOWNLOAD_UNAVAILABLE");
           await new Promise(resolve=>setTimeout(resolve,150*(attempt+1)));
         }
       }
       check();if(failed)return;
       const x=raw as {part:number;body:string};
       if(!x||x.part!==i||typeof x.body!=="string"||x.body.length>349528)throw Error("REPAIR_CHUNK");
       const decoded=atob(x.body),offset=i*chunkBytes,expected=Math.min(chunkBytes,d.bytes-offset);
       if(decoded.length!==expected)throw Error("REPAIR_CHUNK_LENGTH");
       for(let j=0;j<decoded.length;j++)bytes[offset+j]=decoded.charCodeAt(j);
     }catch(error){if(!failed){failed=true;reason=error;}}
   }
 };
 // Wait all active reads to settle before allowing finish or another lease.
 await Promise.all(Array.from({length:Math.min(concurrency,d.chunks)},work));
 if(failed)throw reason;
 check();return bytes;
}
export async function runQueuedConcertRepair(owner:string,rpc:QueueRpc,guard:()=>void,
 preview:(raw:string)=>Promise<QueuedPlan>,apply:(plan:QueuedPlan,leaseGuard:()=>void)=>Promise<unknown>,
 sessionFence?:string):Promise<QueueReceipt|null>{
 guard();if(!uuid.test(owner))throw Error("REPAIR_OWNER");
 // sessionFence is a digest of the authenticated owner/session, not a JWT.
 const key=sessionFence&&/^[0-9a-f]{64}$/.test(sessionFence)?"lm-repair-resume-v1:"+owner+":"+sessionFence:null;
 const locks=typeof navigator!=="undefined"?navigator.locks:undefined;
 const run=async(storage?:Storage):Promise<QueueReceipt|null>=>{
   guard();const started=performance.now(),now=Date.now();
   let saved=storage&&key?readResume(storage,key):null;
   const clear=()=>{if(storage&&key)try{storage.removeItem(key);}catch{}};
   const save=(value:Resume)=>{
     if(!storage||!key)return false;
     try{storage.setItem(key,JSON.stringify(value));return true;}catch{clear();return false;}
   };
   let haveResume=saved!==null;
   if(!saved){
     const claimed=await rpc({p_action:"claim",p_expected_user:owner});guard();
     if(claimed===null)return null;
     const descriptor=checkedDescriptor(claimed);
     saved={descriptor,expiresAt:now+descriptor.leaseMs-1500,phase:"payload"};
     haveResume=save(saved);
   }
   const d=saved.descriptor,deadline=started+Math.min(d.leaseMs,saved.expiresAt-now);
   const check=()=>{guard();if(performance.now()>=deadline)throw Error("REPAIR_LEASE_EXPIRED");};
   const command=(p_action:string,p_part?:number)=>rpc({p_action,p_expected_user:owner,p_id:d.id,p_lease:d.lease,...(p_part===undefined?{}:{p_part})});
   let phase:NonNullable<QueueReceipt["diagnostic"]>="payload";
   let diagnostic:QueueReceipt["diagnostic"];
   try{
     if(saved.phase==="payload"){
       check();const bytes=await fetchPayload(d,command,check);
       const hash=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(x=>x.toString(16).padStart(2,"0")).join("");
       check();if(hash!==d.sha256)throw Error("REPAIR_PAYLOAD_HASH");
       const raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
       phase="preview";const plan=await preview(raw);check();
       const eligible=plan.approvals.filter(x=>Object.prototype.hasOwnProperty.call(d.revisions,x.patch.recordId)&&d.revisions[x.patch.recordId]===x.serverRevision);
       phase="apply";
       // Persist readback phase before invoking any possibly committed CAS.
       // If metadata cannot be saved, remove stale payload state before apply.
       if(haveResume&&!save({...saved,phase:"readback"}))throw Error("REPAIR_RESUME_METADATA_UNAVAILABLE");
       if(eligible.length)await apply({...plan,approvals:eligible},check);
       else diagnostic="local-mismatch";
     }
   }catch(error){
     // A resumed lease might have become stale on the server; never acquire a
     // fresh lease in the same invocation. Finish remains authoritative only.
     check();diagnostic=phase;
     // A sustained network failure is not a business conflict: keep the same
     // lease for the next auto-sync tick instead of spending another claim.
     if(phase==="payload"&&haveResume&&error instanceof Error&&error.message==="REPAIR_DOWNLOAD_UNAVAILABLE")throw error;
   }
   check();
   try{
     const receipt=await command("finish") as QueueReceipt;guard();
     if(!receipt||!["ready","complete","attention"].includes(receipt.state)||!isInt(receipt.done,0,80)||!isInt(receipt.conflicts,0,80)||!isInt(receipt.pending,0,80)||
        receipt.done+receipt.conflicts+receipt.pending!==Object.keys(d.revisions).length||
        (receipt.state==="complete"&&(receipt.conflicts!==0||receipt.pending!==0)))throw Error("REPAIR_RECEIPT");
     clear();
     return diagnostic&&receipt.pending?{...receipt,diagnostic}:receipt;
   }catch(error){
     // The reply may be lost after server finish. Retain only readback metadata
     // until a next call/expiry; no writes are repeated.
     if(haveResume&&(saved.phase==="readback"||phase==="apply"))save({...saved,phase:"readback"});
     else clear();
     throw error;
   }
 };
 if(!key||!locks)return run();
 // Same-origin concurrent tabs cannot resume + apply the same lease together.
 // No lock => no resume metadata, so lease enforcement alone is unchanged.
 return locks.request("lm-repair:"+owner,{ifAvailable:true},async lock=>{
   if(!lock)return null;
   let storage:Storage|undefined;
   try{
     storage=sessionStorage;
     // A newly authenticated session must not retain a former session\'s metadata.
     for(let i=storage.length-1;i>=0;i--){const k=storage.key(i);if(k&&k.startsWith("lm-repair-resume-v1:")&&k!==key)storage.removeItem(k);}
   }catch{storage=undefined;}
   return run(storage);
 });
}
