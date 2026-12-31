import type { EventRecord, MediaAsset } from "../../domain";
import { semanticSyncFields, stableSerialize } from "../sync/revision";

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_ASSETS = 64;
const imageMime = /^image\/(?:jpeg|png|webp|gif|avif)$/i;
type ReadOriginal = (asset: MediaAsset) => Promise<Blob>;

export type MediaProofSummary =
  | { state: "unverified"; reason: "metadata" | "bytes" | "limits" }
  | { state: "verified"; shared: number; localOnly: number; cloudOnly: number; cloudPreservesAll: boolean };
export type MediaProofReceipt = MediaProofSummary & { proofToken?: string };
export type MediaProof =
  | { summary: Extract<MediaProofSummary,{state:"unverified"}> }
  | { summary: Extract<MediaProofSummary,{state:"verified"}>; proposed: EventRecord; originals: Map<string,string> };

function refused(reason: Extract<MediaProofSummary,{state:"unverified"}>["reason"]): MediaProof {
  return {summary:{state:"unverified",reason}};
}

// An embedded original may prove what was stored on this device. A remote URL,
// transient blob URL, thumbnail, unverified display cache or file name cannot.
export async function readInlineOriginal(asset: MediaAsset): Promise<Blob | undefined> {
  if (!/^data:image\/(?:jpeg|png|webp|gif|avif);base64,/i.test(asset.src)) return;
  if (asset.src.length > Math.ceil(MAX_BYTES * 4 / 3) + 64) throw Error("MEDIA_PROOF_LIMIT");
  const separator=asset.src.indexOf(",");
  const header=asset.src.slice(0,separator),data=asset.src.slice(separator+1);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4 !== 0) throw Error("MEDIA_PROOF_INVALID_INLINE");
  const raw = atob(data);
  if(!raw.length||raw.length>MAX_BYTES)throw Error("MEDIA_PROOF_LIMIT");
  const bytes = Uint8Array.from(raw, x => x.charCodeAt(0));
  return new Blob([bytes],{type:header.slice(5,-7).toLowerCase()});
}

function exactTombs(record:EventRecord) {
  return [...(record.mediaTombstones??[])].sort((a,b)=>a.id.localeCompare(b.id));
}

function validInventory(record:EventRecord) {
  const removed=exactTombs(record), ids=new Set<string>(), tombIds=new Set<string>();
  for(const x of removed){
    if(!x.id||!x.deletedAt||tombIds.has(x.id))return false;
    tombIds.add(x.id);
  }
  for(const a of record.media){
    if(!a.id||a.recordId!==record.id||ids.has(a.id)||tombIds.has(a.id))return false;
    ids.add(a.id);
  }
  return true;
}

// Only transport data and missing descriptive dimensions may differ. In
// particular, a shared ID with a new role/title/known metadata is not a
// byte-equivalent transport conversion; keep both versions for review.
function mediaMeaning(asset:MediaAsset) {
  const {src:_,storagePath:__,source:___,createdAt:____,updatedAt:_____,
    width:______ ,height:_______,size:________,mimeType:_________,...meaning}=asset;
  return stableSerialize(meaning);
}
const fillable=["width","height","size","mimeType"] as const;
function compatible(a:MediaAsset,b:MediaAsset){
  return mediaMeaning(a)===mediaMeaning(b)&&fillable.every(k=>a[k]==null||b[k]==null||a[k]===b[k]);
}

async function originalDigest(asset:MediaAsset,read:ReadOriginal,guard:()=>void){
  guard();const blob=await read(asset);guard();
  const mime=(blob.type||asset.mimeType||"").toLowerCase();
  if(!blob.size||blob.size>MAX_BYTES||!imageMime.test(mime)||
     (asset.size!=null&&asset.size!==blob.size)||
     (asset.mimeType!=null&&asset.mimeType.toLowerCase()!==mime))throw Error("MEDIA_PROOF_UNAVAILABLE");
  const bytes=await blob.arrayBuffer();guard();
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));guard();
  const hash=Array.from(digest,b=>b.toString(16).padStart(2,"0")).join("");
  // A stale inline edit must not be uploaded under an older immutable path.
  if(asset.storagePath&&asset.storagePath.match(/\/([a-f0-9]{64})\.(?:jpg|png|webp|gif|avif)$/)?.[1]!==hash)
    throw Error("MEDIA_PROOF_UNAVAILABLE");
  return hash;
}

/** Read-only no-common-baseline proof. A caller must validate owner, absence
 * of a ledger baseline, and exact local/server revisions before AND after.
 * All media are verified, including exclusive assets. No email, URLs, private
 * raw bytes or hashes need to be shown in the UI or sent to analytics. */
export async function verifyUnbasedMedia(local:EventRecord,cloud:EventRecord,
    readLocal:ReadOriginal,readCloud:ReadOriginal,guard:()=>void):Promise<MediaProof>{
  guard();
  if(local.id!==cloud.id||local.deletedAt||cloud.deletedAt||
     stableSerialize(semanticSyncFields(local,false))!==stableSerialize(semanticSyncFields(cloud,false))||
     stableSerialize(exactTombs(local))!==stableSerialize(exactTombs(cloud))||
     !validInventory(local)||!validInventory(cloud))return refused("metadata");
  if(local.media.length+cloud.media.length>MAX_ASSETS||!local.media.length&&!cloud.media.length)
    return refused("limits");
  const aById=new Map(local.media.map(a=>[a.id,a]));
  const bById=new Map(cloud.media.map(b=>[b.id,b]));
  for(const a of local.media){
    const b=bById.get(a.id);
    if(b&&!compatible(a,b))return refused("metadata");
  }
  const originals=new Map<string,string>();let shared=0,localOnly=0,cloudOnly=0;
  const proposed:MediaAsset[]=[];let cloudPreservesAll=true;
  try {
    for(const b of cloud.media){
      const a=aById.get(b.id);
      const hash=await originalDigest(b,readCloud,guard);
      originals.set(b.id,hash);
      if(a){
        if(await originalDigest(a,readLocal,guard)!==hash)return refused("bytes");
        shared++;
        const next={...b,...Object.fromEntries(fillable.filter(k=>b[k]==null&&a[k]!=null).map(k=>[k,a[k]]))};
        if(fillable.some(k=>next[k]!==b[k]))cloudPreservesAll=false;
        proposed.push(next);
      }else{cloudOnly++;proposed.push(b);}
    }
    for(const a of local.media){
      if(bById.has(a.id))continue;
      originals.set(a.id,await originalDigest(a,readLocal,guard));
      localOnly++;cloudPreservesAll=false;proposed.push(a);
    }
  }catch{
    guard(); // account changes must propagate instead of returning old UI results
    return refused("bytes");
  }
  guard();
  return {summary:{state:"verified",shared,localOnly,cloudOnly,cloudPreservesAll},
    proposed:{...cloud,media:proposed},originals};
}
