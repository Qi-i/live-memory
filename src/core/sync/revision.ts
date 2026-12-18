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
