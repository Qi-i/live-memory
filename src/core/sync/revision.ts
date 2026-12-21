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
