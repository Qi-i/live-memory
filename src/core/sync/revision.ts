import type { EventRecord, MediaAsset } from "../../domain";

/**
 * The record's *meaningful* revision. Cloud transport URLs, sync timestamps,
 * upload provenance and record creation timestamps are not user edits.
 *
 * No framework, localStorage, clock, network or database dependency is allowed
 * inside this module: it must be portable to a future Android data client.
 */
function canonicalMedia(asset: MediaAsset) {
  const {
    src, source: _source, updatedAt: _updatedAt, createdAt: _createdAt,
    ...stable
  } = asset;
  return {
    ...stable,
    // Signed URLs rotate and must never constitute a new media revision.
    // Local-only image bytes remain part of the revision until uploaded.
    src: asset.storagePath ? "" : src,
  };
}

export function canonicalRecord(record: EventRecord, includeMedia = true): unknown {
  const {
    schemaVersion: _schemaVersion, syncedAt: _syncedAt,
    updatedAt: _updatedAt, createdAt: _createdAt,
    media, mediaTombstones, ...content
  } = record;
  return {
    ...content,
    media: includeMedia
      ? media.map(canonicalMedia).sort((a, b) => a.id.localeCompare(b.id))
      : [],
    mediaTombstones: includeMedia
      ? (mediaTombstones ?? []).map((item) => ({ ...item })).sort((a, b) => a.id.localeCompare(b.id))
      : [],
  };
}

export function stableSerialize(value: unknown): string {
  return JSON.stringify(sortObject(value));
}

function sortObject(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortObject);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, sortObject(item)]),
  );
}

export function recordContentEqual(
  left: EventRecord, right: EventRecord, includeMedia = true,
): boolean {
  return stableSerialize(canonicalRecord(left, includeMedia))
    === stableSerialize(canonicalRecord(right, includeMedia));
}

/** A strict extension of the same record: no local asset, description, edit or
 * deletion is lost. All private bytes are still verified by prepareIncoming.
 * An ID/title alone does not prove that two images have the same contents. */
export function isCloudMediaEnrichment(here:EventRecord,there:EventRecord):boolean {
  if(here.id!==there.id||here.deletedAt||there.deletedAt||!recordContentEqual(here,there,false))return false;
  const tombs=(r:EventRecord)=>[...(r.mediaTombstones??[])].sort((a,b)=>a.id.localeCompare(b.id));
  if(stableSerialize(tombs(here))!==stableSerialize(tombs(there)))return false;
  const removed=new Set(tombs(here).map(a=>a.id));
  const unique=(r:EventRecord)=>r.media.every(a=>a.id&&a.recordId===r.id&&!removed.has(a.id))&&
    new Set(r.media.map(a=>a.id)).size===r.media.length;
  if(!unique(here)||!unique(there)||here.media.length>there.media.length)return false;
  const cloud=new Map(there.media.map(a=>[a.id,a]));
  const localIds=new Set(here.media.map(a=>a.id));
  const external=(s:string)=>/^https:\/\/img\.alicdn\.com\/[^\s<>"']+$/.test(s);
  for(const a of here.media){
    const b=cloud.get(a.id);
    if(!b||a.kind!==b.kind||a.title!==b.title)return false;
    // Old importer can leave an image slot with no recoverable source or cache
    // key. It is a placeholder, not a second original. Preserve all editable
    // metadata; the cloud copy still has to pass the transport's byte checks.
    const placeholder=!a.src&&!a.storagePath&&!!(b.storagePath||external(b.src));
    if(a.storagePath? a.storagePath!==b.storagePath||/^(?:data:|blob:)/i.test(a.src??""):
      !placeholder&&!(a.src===b.src&&external(a.src)&&!b.storagePath))return false;
    for(const k of ["width","height","size","mimeType"] as const){
      if(a[k]!=null&&a[k]!==b[k])return false;
    }
    const rest=(v:MediaAsset)=>{const {width,height,size,mimeType,...other}=canonicalMedia(v);return other;};
    if(stableSerialize(rest(placeholder?{...a,src:b.src,storagePath:b.storagePath}:a))!==stableSerialize(rest(b)))return false;
  }
  return there.media.every(a=>localIds.has(a.id)||Boolean(a.storagePath?.trim()||external(a.src)));
}

/** Clocks cannot displace a local original or deletion. A secure-cloud
 * addition can be eligible for download only when its own creation falls
 * inside the verified edit interval; incoming bytes are checked separately. */
export function canUseWebEditClock(local:EventRecord,remote:EventRecord,addedWithinCloudEdit?:(created:string)=>boolean):boolean{
  // A newer text edit must not disguise an unsent photo or a different original.
  // Identical transport-free media can accompany any ordinary field update.
  const signature=(r:EventRecord)=>stableSerialize({
    media:r.media.map(canonicalMedia).sort((a,b)=>a.id.localeCompare(b.id)),
    tombstones:[...(r.mediaTombstones??[])].sort((a,b)=>a.id.localeCompare(b.id)),
  });
  if(signature(local)===signature(remote))return true;
  if(local.media.length!==remote.media.length){
    if(!addedWithinCloudEdit||local.id!==remote.id||local.deletedAt||remote.deletedAt||
       local.media.length>=remote.media.length)return false;
    // Only exact pre-existing originals plus verified, later additions may
    // use this branch. Missing originals and changes to deletion history
    // must still go to explicit resolution, never timestamp replacement.
    const tombstones=(r:EventRecord)=>stableSerialize([...(r.mediaTombstones??[])].sort((a,b)=>a.id.localeCompare(b.id)));
    if(tombstones(local)!==tombstones(remote))return false;
    const byId=new Map(remote.media.map(asset=>[asset.id,asset]));
    const localIds=new Set(local.media.map(asset=>asset.id));
    const removedIds=new Set((local.mediaTombstones??[]).map(item=>item.id));
    if(byId.size!==remote.media.length||localIds.size!==local.media.length||
       new Set(remote.media.map(asset=>asset.storagePath)).size!==remote.media.length)return false;
    if(!local.media.every(asset=>{
      const found=byId.get(asset.id);
      return Boolean(asset.storagePath&&found&&!/^(?:blob:|data:)/i.test(asset.src??"")&&
        stableSerialize(canonicalMedia(asset))===stableSerialize(canonicalMedia(found)));
    }))return false;
    return remote.media.every(asset=>Boolean(asset.id?.trim()&&asset.storagePath?.trim()&&asset.recordId===remote.id&&!removedIds.has(asset.id)&&
      (localIds.has(asset.id)||addedWithinCloudEdit(asset.createdAt))));
  }
  const paths=new Map(local.media.map(asset=>[asset.id,asset.storagePath]));
  if(paths.size!==local.media.length||
     new Set(remote.media.map(asset=>asset.id)).size!==remote.media.length||
     !remote.media.every(asset=>Boolean(asset.storagePath)&&paths.get(asset.id)===asset.storagePath))return false;
  const tombstones=(r:EventRecord)=>stableSerialize([...(r.mediaTombstones??[])].sort((a,b)=>a.id.localeCompare(b.id)));
  return tombstones(local)===tombstones(remote);
}

/**
 * SHA-256 makes persisted baselines compact without exposing private notes,
 * ticket information or image data in the metadata store.
 * No weak non-cryptographic hash is used to decide whether to overwrite data.
 */
export async function recordRevision(
  record: EventRecord,
  includeMedia = true,
): Promise<string> {
  const value = stableSerialize(canonicalRecord(record, includeMedia));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}


/** Only representation differences; never "fill" unknown values when the
 * common history is absent. Empty optional fields describe the same absence.
 * Title city suffixes are display-only when the explicit city agrees. */
function comparableMetadata(record:EventRecord){
  const value=canonicalRecord(record,false) as Record<string,unknown>;
  for(const k of ["time","address","coordinates","price","publicPriceRange","seat","note","sourceUrl","importConfidence","deletedAt"]){
    if(value[k]===null||value[k]===undefined||value[k]==="")delete value[k];
  }
  if(typeof value.city==="string"&&typeof value.title==="string"){
    const city=value.city.trim().replace(/市$/,"");
    // Same anchored known-city rule as displayConcertTitle; an internal dash
    // belongs to the event title, not the trailing city suffix.
    if(city){
      const escaped=city.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
      const tail=new RegExp("\\s*[-‐‑–—－]\\s*"+escaped+"市?站\\s*$").exec(value.title);
      if(tail)value.title=value.title.slice(0,tail.index).trimEnd()||value.title;
    }
  }
  return value;
}

export function semanticSyncFields(record:EventRecord,includeMedia:boolean){
  const out=comparableMetadata(record);
  if(includeMedia){
    out.media=record.media.map(a=>{
      const m=canonicalMedia(a) as Record<string,unknown>;
      for(const k of ["title","width","height","size","mimeType"])if(m[k]===undefined||m[k]===null||m[k]==="")delete m[k];
      return m;
    }).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
    out.mediaTombstones=(record.mediaTombstones??[]).map(t=>({...t})).sort((a,b)=>a.id.localeCompare(b.id));
  }
  return out;
}

/** Prove an inline image is the immutable referenced original before
 * accepting representation-only reconciliation; a blob cannot prove that. */
async function safePrivateReferences(record:EventRecord){
  for(const a of record.media){
    if(!a.storagePath)continue;
    if(!a.src||/^https:\/\//i.test(a.src))continue;
    const hash=a.storagePath.match(/\/([a-f0-9]{64})\.(?:jpg|png|webp|gif|avif)$/)?.[1];
    const encoded=a.src.match(/^data:image\/(?:jpeg|png|webp|gif|avif);base64,([A-Za-z0-9+/]+={0,2})$/i)?.[1];
    if(!hash||!encoded||encoded.length>44_739_288)return false;
    try{
      const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
      if(digest!==hash)return false;
    }catch{return false;}
  }
  return true;
}

/** Reconstruct the exact acknowledged ancestor from the two current
 * variants. A bounded SHA-256 search proves common history without storing
 * private record bodies or inventing a base. Each differing field must
 * match precisely one side of that ancestor. Coupled event identity fields
 * must not be changed independently on both sides; media/deletion conflicts
 * always require their own established proof. */
export async function safeReconcileRecord(local:EventRecord,remote:EventRecord,includeMedia:boolean,base?:string):
  Promise<{kind:"equivalent"}|{kind:"merge";record:EventRecord}|undefined>{
  if(local.id!==remote.id||local.deletedAt!==remote.deletedAt)return;
  const a=semanticSyncFields(local,includeMedia),b=semanticSyncFields(remote,includeMedia);
  if(stableSerialize(a)===stableSerialize(b)){
    if(!includeMedia||await safePrivateReferences(local)&&await safePrivateReferences(remote))return {kind:"equivalent"};
    return;
  }
  if(!base&&!local.deletedAt&&!remote.deletedAt&&includeMedia&&
    stableSerialize(comparableMetadata(local))===stableSerialize(comparableMetadata(remote))&&
    await safePrivateReferences(local)&&await safePrivateReferences(remote)){
    // Same verified immutable reference plus missing image facts is not a
    // competing user edit. Reject changes to known facts/role/title or tombs.
    const clean=(r:EventRecord)=>({...r,media:r.media.map(m=>m.storagePath?{...m,src:""}:m)});
    if(isCloudMediaEnrichment(clean(local),clean(remote)))return {kind:"equivalent"};
  }
  if(!base||local.deletedAt||remote.deletedAt)return;
  // Keep original canonical digest compatible with already stored baselines.
  const aa=canonicalRecord(local,includeMedia) as Record<string,unknown>;
  const bb=canonicalRecord(remote,includeMedia) as Record<string,unknown>;
  const fields=[...new Set([...Object.keys(aa),...Object.keys(bb)])].filter(k=>stableSerialize(aa[k])!==stableSerialize(bb[k]));
  if(fields.length<2||fields.length>8||fields.some(k=>["id","media","mediaTombstones","deletedAt"].includes(k)))return;
  if(includeMedia&&(!await safePrivateReferences(local)||!await safePrivateReferences(remote)))return;
  const eventIdentity=new Set(["title","date","time","city","venue","address","coordinates","status","recordState","category"]);
  for(let mask=1;mask<(1<<fields.length)-1;mask++){
    const ancestor={...aa};
    for(let i=0;i<fields.length;i++){
      const key=fields[i],v=(mask&(1<<i))?bb[key]:aa[key];
      if(v===undefined)delete ancestor[key];else ancestor[key]=v;
    }
    const bytes=new TextEncoder().encode(stableSerialize(ancestor));
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
    if(hash!==base)continue;
    const hereChanged=fields.filter((_,i)=>Boolean(mask&(1<<i)));
    const thereChanged=fields.filter((_,i)=>!(mask&(1<<i)));
    if(hereChanged.some(k=>eventIdentity.has(k))&&thereChanged.some(k=>eventIdentity.has(k)))return;
    // Local media bytes retained for the existing uploader; remote data
    // fields only replace those proven untouched in this device.
    const merged={...local} as unknown as Record<string,unknown>;
    const rhs=remote as unknown as Record<string,unknown>;
    for(const key of thereChanged){if(rhs[key]===undefined)delete merged[key];else merged[key]=rhs[key];}
    merged.updatedAt=new Date().toISOString();
    return {kind:"merge",record:merged as unknown as EventRecord};
  }
}
