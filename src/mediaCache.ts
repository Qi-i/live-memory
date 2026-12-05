import { useEffect, useState } from "react";
import type { EventRecord, MediaAsset } from "./domain";

const CACHE_PREFIX = "live-memory-media-v4";
const LEGACY_SCOPED_PREFIX = "live-memory-media-v3";
const objectUrls = new Map<string, string>();
const pendingSources = new Map<string, Promise<string>>();
const pendingCacheReads = new Map<string, Promise<string>>();
const pendingInlinePriming = new Map<string, Promise<boolean>>();
const primedInline = new Set<string>();
// Only active decodes share promises. Completed images are held in a bounded
// LRU weighted by decoded pixels, not compressed file size.
const pendingDecodes = new Map<string, Promise<HTMLImageElement | null>>();
const decodedImages = new Map<string, {image:HTMLImageElement;pixels:number}>();
const mediaDimensions = new Map<string,{width:number;height:number}>();
const DECODE_PIXEL_BUDGET = 24_000_000;
const DECODE_ENTRY_LIMIT = 48;
const DIMENSION_ENTRY_LIMIT = 2048;
let retainedPixels=0;
/** Separate network/cache and decoded-image budgets. Queued tasks carry a
 * scope predicate; cancellation resolves obsolete jobs without starting them.
 * Running jobs retain their slots until settled, including after logout. */
class ScopedWorkPool {
  private active=0;
  private waiting:Array<()=>void>=[];
  constructor(private readonly limit:number){}
  async run<T>(current:()=>boolean,work:()=>Promise<T>,cancelled:T):Promise<T>{
    if(!current())return cancelled;
    if(this.active>=this.limit)await new Promise<void>(resolve=>this.waiting.push(resolve));
    else this.active++;
    try{return current()?await work():cancelled}
    finally{
      const next=this.waiting.shift();
      if(next)next();else this.active--;
    }
  }
}
const decodePool=new ScopedWorkPool(4);
const sourcePool=new ScopedWorkPool(6);
// Disk hits must not wait behind slow remote downloads.
const cacheReadPool=new ScopedWorkPool(8);
let scopeAbort=new AbortController();
function decodedIdentity(asset:MediaAsset){
  // Inline originals without immutable storage identity may be replaced.
  return mediaIdentity(asset)||`inline:${asset.id}:${asset.updatedAt||""}:${asset.src||""}`;
}
function retainDecoded(identity:string,image:HTMLImageElement){
  const width=image.naturalWidth,height=image.naturalHeight,pixels=width*height;
  if(!(pixels>0&&Number.isFinite(pixels)))return;
  mediaDimensions.delete(identity);
  mediaDimensions.set(identity,{width,height});
  while(mediaDimensions.size>DIMENSION_ENTRY_LIMIT){
    const oldest=mediaDimensions.keys().next().value;
    if(oldest===undefined)break;
    mediaDimensions.delete(oldest);
  }
  const prior=decodedImages.get(identity);
  if(prior){retainedPixels-=prior.pixels;decodedImages.delete(identity)}
  if(pixels>DECODE_PIXEL_BUDGET)return;
  decodedImages.set(identity,{image,pixels});retainedPixels+=pixels;
  while(retainedPixels>DECODE_PIXEL_BUDGET||decodedImages.size>DECODE_ENTRY_LIMIT){
    const oldest=decodedImages.keys().next().value;
    if(oldest===undefined)break;
    retainedPixels-=decodedImages.get(oldest)!.pixels;decodedImages.delete(oldest);
  }
}
const verifiedOfflineImages = new Set<string>();
const MEDIA_CACHE_SCOPE_EVENT = "live-memory:media-cache-scope";
let cleanupRegistered = false;
let mediaCacheScope = "anonymous";
let mediaCacheEpoch = 0;

/** Fence a multi-step consumer, not just each individual fetch. A later
 * iteration must never resolve an old owner's asset in a new owner scope. */
export function captureMediaCacheScope(){
  const epoch=mediaCacheEpoch;
  return ()=>epoch===mediaCacheEpoch;
}

async function secureIdentity(value:string) {
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));
  return Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("");
}
async function currentCacheName(scope = mediaCacheScope) {
  return `${CACHE_PREFIX}-${await secureIdentity(scope || "anonymous")}`;
}
async function openScopedCache(epoch:number){
  const name=await currentCacheName();
  if(epoch!==mediaCacheEpoch)throw Error("V3_OFFLINE_ACCOUNT_CHANGED");
  const cache=await caches.open(name);
  if(epoch!==mediaCacheEpoch)throw Error("V3_OFFLINE_ACCOUNT_CHANGED");
  return cache;
}

function resetObjectUrls() {
  scopeAbort.abort();scopeAbort=new AbortController();
  objectUrls.forEach((url) => URL.revokeObjectURL(url));
  objectUrls.clear();
  pendingSources.clear();
  pendingCacheReads.clear();
  pendingInlinePriming.clear();
  primedInline.clear();
  decodedImages.clear();
  pendingDecodes.clear();
  mediaDimensions.clear();
  retainedPixels=0;
  verifiedOfflineImages.clear();
}

export function setMediaCacheScope(scope: string) {
  const next = scope.trim() || "anonymous";
  if (mediaCacheScope === next) return;
  mediaCacheEpoch += 1;
  resetObjectUrls();
  mediaCacheScope = next;
  // Older cache bytes remain on disk for explicit recovery. A short
  // hash cannot establish account ownership; only verified V3 content
  // may migrate automatically into the new account namespace.
  if (typeof window !== "undefined") window.dispatchEvent(new Event(MEDIA_CACHE_SCOPE_EVENT));
}

function isInlineSource(src: string) {
  return src.startsWith("data:") || src.startsWith("blob:");
}

function mediaIdentity(asset: MediaAsset) {
  // Storage paths are immutable per media asset in Live Memory. Signed URLs and
  // sync timestamps can rotate without changing the underlying image, so the
  // persistent cache key must remain stable across views and cloud refreshes.
  if (asset.storagePath) return `storage:${asset.storagePath}`;
  if (asset.src && !isInlineSource(asset.src)) return `url:${asset.src}`;
  return "";
}

export function peekResolvedMediaSource(asset?: MediaAsset) {
  if (!asset) return "";
  if (asset.src && isInlineSource(asset.src) && !asset.storagePath?.includes("/v3/")) return asset.src;
  const identity = mediaIdentity(asset);
  return identity ? objectUrls.get(identity) || "" : "";
}

function hashIdentity(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function requestForHash(hash:string,basePath="/live-memory/"){
  const origin=typeof window==="undefined"?"https://local.invalid":window.location.origin;
  return new Request(new URL(`${basePath}__media-cache__/${hash}`,origin).toString());
}
async function cacheRequest(identity:string){
  return requestForHash(await secureIdentity(identity));
}

// Old FNV-32 cache names/keys can collide across owners or images. Only a
// content-addressed V3 original has independent proof of its bytes; copy it
// after SHA verification, never read unverified V2 bytes under a new owner.
async function matchCachedMedia(cache:Cache,asset:MediaAsset,identity:string,epoch:number){
  const scope=mediaCacheScope;
  const key=await cacheRequest(identity);
  if(epoch!==mediaCacheEpoch)return undefined;
  const primary=await cache.match(key);
  if(primary||!isContentAddressed(asset)||epoch!==mediaCacheEpoch)return primary;
  const legacyName=`${LEGACY_SCOPED_PREFIX}-${hashIdentity(scope||"anonymous")}`;
  const names=await caches.keys();
  if(epoch!==mediaCacheEpoch||!names.includes(legacyName))return undefined;
  const legacy=await caches.open(legacyName);
  if(epoch!==mediaCacheEpoch)return undefined;
  for(const base of ["/live-memory/","/live-memory/v3-beta/","/"]){
    const old=await legacy.match(requestForHash(hashIdentity(identity),base));
    if(!old||epoch!==mediaCacheEpoch)continue;
    const bytes=await old.blob();
    try{await verifyContentAddressedBlob(asset,bytes)}catch{continue}
    if(epoch!==mediaCacheEpoch)return undefined;
    const response=new Response(bytes,{headers:{"content-type":bytes.type||asset.mimeType||"application/octet-stream"}});
    await cache.put(key,response.clone()).catch(()=>undefined);
    return epoch===mediaCacheEpoch?response:undefined;
  }
  return undefined;
}
function isContentAddressed(asset: MediaAsset) {
  return !!asset.storagePath?.includes("/v3/");
}
async function verifyContentAddressedBlob(asset: MediaAsset, blob: Blob) {
  const mime = (blob.type && blob.type !== "application/octet-stream"
    ? blob.type : asset.mimeType || "").toLowerCase();
  if (!blob.size || blob.size > 32 * 1024 * 1024 ||
      !/^(image\/jpeg|image\/png|image\/webp|image\/gif|image\/avif)$/.test(mime))
    throw new Error("V3_OFFLINE_MEDIA_INVALID");
  const match = asset.storagePath?.match(
    /\/v3\/[a-f0-9]{64}\/[a-f0-9]{64}\/([a-f0-9]{64})\.(?:jpg|png|webp|gif|avif)$/
  );
  if (!match) throw new Error("V3_OFFLINE_MEDIA_INVALID_PATH");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  if (hash !== match[1]) throw new Error("V3_OFFLINE_MEDIA_SHA256_MISMATCH");
}

function registerCleanup() {
  if (cleanupRegistered || typeof window === "undefined") return;
  cleanupRegistered = true;
  window.addEventListener("pagehide", (event) => {
    // BFCache keeps the document alive. Revoking object URLs here would leave
    // restored views holding dead poster URLs and force a second decode/load.
    if ((event as PageTransitionEvent).persisted) return;
    resetObjectUrls();
  });
}

async function readCachedSource(asset: MediaAsset, identity: string, epoch: number) {
  if (typeof caches === "undefined" || epoch !== mediaCacheEpoch) return "";
  const existing = pendingCacheReads.get(identity);
  if (existing) return existing;
  const task = cacheReadPool.run(()=>epoch===mediaCacheEpoch,async () => {
    const cache = await openScopedCache(epoch);
    if (epoch !== mediaCacheEpoch) return "";
    const response = await matchCachedMedia(cache, asset, identity, epoch);
    if (!response || epoch !== mediaCacheEpoch) return "";
    const blob = await response.blob();
    if (!blob.size || epoch !== mediaCacheEpoch) return "";
    // A visual read must verify the original just as an offline sync does.
    if (isContentAddressed(asset)) {
      try { await verifyContentAddressedBlob(asset, blob); }
      catch(error) {
        if(epoch===mediaCacheEpoch)verifiedOfflineImages.delete(identity);
        throw error;
      }
    }
    if (epoch !== mediaCacheEpoch) return "";
    const current = objectUrls.get(identity);
    if (current) return current;
    const objectUrl = URL.createObjectURL(blob);
    objectUrls.set(identity, objectUrl);
    registerCleanup();
    return objectUrl;
  },"");
  pendingCacheReads.set(identity, task);
  try { return await task; }
  finally { if (pendingCacheReads.get(identity) === task) pendingCacheReads.delete(identity); }
}

/** Store actual private image bytes before committing a V3 remote pull.
 * A signed URL is not an offline backup: it expires and may be uncacheable.
 * A cache write failure must abort the caller's local-record reconciliation.
 */
/** Keep bandwidth bounded: previously verified bytes are reused across sync
 * checks and app views. The per-scope CacheStorage entry must still exist;
 * a previously unverified view cache is hashed once before accepting it.
 */
export async function hasVerifiedOfflineMedia(asset: MediaAsset): Promise<boolean> {
  if (!asset.storagePath || typeof caches === "undefined") return false;
  const epoch = mediaCacheEpoch;
  const identity = mediaIdentity(asset);
  const cache = await openScopedCache(epoch);
  if (epoch !== mediaCacheEpoch) throw new Error("V3_OFFLINE_ACCOUNT_CHANGED");
  const response = await matchCachedMedia(cache, asset, identity, epoch);
  if (epoch !== mediaCacheEpoch) throw new Error("V3_OFFLINE_ACCOUNT_CHANGED");
  if (!response) {
    verifiedOfflineImages.delete(identity);
    return false;
  }
  // Another tab or an older build can replace a CacheStorage entry.
  // Recheck content-addressed originals rather than trusting an in-memory flag.
  if (verifiedOfflineImages.has(identity) && !isContentAddressed(asset)) return true;
  const blob = await response.blob();
  if (epoch !== mediaCacheEpoch) throw new Error("V3_OFFLINE_ACCOUNT_CHANGED");
  const mime = (blob.type && blob.type !== "application/octet-stream"
    ? blob.type : asset.mimeType || "").toLowerCase();
  if (!blob.size || blob.size > 32 * 1024 * 1024 ||
      !/^(image\/jpeg|image\/png|image\/webp|image\/gif|image\/avif)$/.test(mime)) return false;
  if (isContentAddressed(asset)) {
    try { await verifyContentAddressedBlob(asset, blob); }
    catch { if(epoch===mediaCacheEpoch)verifiedOfflineImages.delete(identity); return false; }
  }
  if (epoch !== mediaCacheEpoch) throw new Error("V3_OFFLINE_ACCOUNT_CHANGED");
  verifiedOfflineImages.add(identity);
  return true;
}

export async function persistVerifiedOfflineMedia(asset: MediaAsset, blob: Blob): Promise<void> {
  const epoch = mediaCacheEpoch;
  const identity = mediaIdentity(asset);
  if (!asset.storagePath || !identity || typeof caches === "undefined") {
    throw new Error("V3_OFFLINE_CACHE_UNAVAILABLE");
  }
  const mime = (blob.type && blob.type !== "application/octet-stream"
    ? blob.type : asset.mimeType || "").toLowerCase();
  if (!/^(image\/jpeg|image\/png|image\/webp|image\/gif|image\/avif)$/.test(mime) ||
      !blob.size || blob.size > 32 * 1024 * 1024) {
    throw new Error("V3_OFFLINE_MEDIA_INVALID");
  }

  // New private V3 paths are content-addressed; verify the bytes before
  // trusting them as recoverable images. Never accept corrupted snapshots.
  if (isContentAddressed(asset)) await verifyContentAddressedBlob(asset, blob);

  if (epoch !== mediaCacheEpoch) throw new Error("V3_OFFLINE_ACCOUNT_CHANGED");
  const key=await cacheRequest(identity);
  const cache = await openScopedCache(epoch);
  if (epoch !== mediaCacheEpoch) throw new Error("V3_OFFLINE_ACCOUNT_CHANGED");
  await cache.put(key, new Response(blob, {
    headers: { "content-type": mime },
  }));
  if (epoch !== mediaCacheEpoch) throw new Error("V3_OFFLINE_ACCOUNT_CHANGED");
  verifiedOfflineImages.add(identity);
}

async function persistInlineSource(asset: MediaAsset, identity: string, epoch: number) {
  if (!identity || typeof caches === "undefined" || !asset.src || !isInlineSource(asset.src)) return false;
  if (primedInline.has(identity)) return true;
  const existing = pendingInlinePriming.get(identity);
  if (existing) return existing;
  const task = (async () => {
    try {
      const response = await fetch(asset.src);
      if (!response.ok) return false;
      const blob = await response.blob();
      if (!blob.size || epoch !== mediaCacheEpoch) return false;
      const key=await cacheRequest(identity);
      const cache = await openScopedCache(epoch);
      if (epoch !== mediaCacheEpoch) return false;
      await cache.put(key, new Response(blob, {
        headers: { "content-type": blob.type || asset.mimeType || "application/octet-stream" },
      }));
      if (epoch !== mediaCacheEpoch) return false;
      verifiedOfflineImages.delete(identity);
      primedInline.add(identity);
      return true;
    } catch { return false; }
  })();
  pendingInlinePriming.set(identity,task);
  try { return await task; }
  finally { if (pendingInlinePriming.get(identity) === task) pendingInlinePriming.delete(identity); }
}

async function fetchAndCache(asset: MediaAsset, identity: string, epoch: number) {
  if (!asset.src||epoch!==mediaCacheEpoch) return "";
  const ownerSignal=scopeAbort.signal;
  const controller=new AbortController();
  const abort=()=>controller.abort();
  ownerSignal.addEventListener("abort",abort,{once:true});
  const timeout=setTimeout(abort,25000);
  let cacheable:Response,blob:Blob;
  try{
    const response=await fetch(asset.src,{mode:"cors",credentials:"omit",cache:"force-cache",signal:controller.signal});
    if(!response.ok||response.type==="opaque")throw Error(`Image request failed: ${response.status}`);
    cacheable=response.clone();
    blob=await response.blob();
  }finally{
    clearTimeout(timeout);ownerSignal.removeEventListener("abort",abort);
  }
  if (!blob.size) throw new Error("Image response was empty");
  if (epoch !== mediaCacheEpoch) return "";
  if (isContentAddressed(asset)) {
    // Verify even on browsers where CacheStorage is unavailable. If a
    // persistent write fails, never fall back to the unverified signed URL.
    if (typeof caches !== "undefined") {
      try { await persistVerifiedOfflineMedia(asset, blob); }
      catch (error) {
        // Display may proceed with independently verified local bytes if the
        // cache quota is exhausted; sync callers still require persistence.
        if (epoch !== mediaCacheEpoch) return "";
        await verifyContentAddressedBlob(asset, blob);
      }
    } else await verifyContentAddressedBlob(asset, blob);
  } else if (typeof caches !== "undefined") {
    const key=await cacheRequest(identity);
    const cache = await openScopedCache(epoch);
    if (epoch !== mediaCacheEpoch) return "";
    await cache.put(key, cacheable).catch(() => undefined);
    if (epoch === mediaCacheEpoch) verifiedOfflineImages.delete(identity);
  }
  if (epoch !== mediaCacheEpoch) return "";
  const resolved = objectUrls.get(identity);
  if (resolved) return resolved;
  const objectUrl = URL.createObjectURL(blob);
  objectUrls.set(identity, objectUrl);
  registerCleanup();
  return objectUrl;
}

export async function resolveMediaSource(asset?: MediaAsset, allowNetwork = true): Promise<string> {
  if (!asset?.src && !asset?.storagePath) return "";
  const epoch = mediaCacheEpoch;
  if (asset.src && isInlineSource(asset.src) && !isContentAddressed(asset)) {
    if (asset.storagePath) void persistInlineSource(asset, mediaIdentity(asset), epoch);
    return asset.src;
  }

  const identity = mediaIdentity(asset);
  if (!identity) return asset.src || "";
  const inMemory = objectUrls.get(identity);
  if (inMemory) return inMemory;
  // A cache-only miss must not poison a simultaneous network-capable
  // lookup, nor join an ongoing download as if it were an offline hit.
  if (!allowNetwork) {
    const cached = await readCachedSource(asset, identity, epoch).catch(() => "");
    // Reading a data:/blob: source is local and still requires SHA validation.
    if (cached || epoch !== mediaCacheEpoch || !asset.src || !isInlineSource(asset.src)) return cached;
    return sourcePool.run(()=>epoch===mediaCacheEpoch,()=>fetchAndCache(asset,identity,epoch).catch(()=>""),"");
  }
  const existing = pendingSources.get(identity);
  if (existing) return existing;

  const task = (async () => {
    const cached = await readCachedSource(asset, identity, epoch).catch(() => "");
    if (epoch !== mediaCacheEpoch) return "";
    if (cached) return cached;
    if (!asset.src) return "";
    return sourcePool.run(()=>epoch===mediaCacheEpoch,async()=>{
      // A concurrent cache-only or preload operation may have resolved this
      // identity while the network budget was occupied.
      const ready=objectUrls.get(identity);
      if(ready)return ready;
      try {
        return await fetchAndCache(asset, identity, epoch);
      } catch {
        return epoch === mediaCacheEpoch && !isContentAddressed(asset) ? asset.src || "" : "";
      }
    },"");
  })();

  pendingSources.set(identity, task);
  // An old account's request must never remove a new account's in-flight entry.
  void task.finally(() => {
    if (pendingSources.get(identity) === task) pendingSources.delete(identity);
  });
  return task;
}

export function useCachedMediaSrc(asset?: MediaAsset, enabled=true) {
  const identity=asset?decodedIdentity(asset):"";
  const [epoch]=useState(()=>mediaCacheEpoch);
  const [resolved,setResolved]=useState(()=>({identity,epoch,src:peekResolvedMediaSource(asset)}));
  useEffect(()=>{
    let active=true;
    setResolved({identity,epoch,src:epoch===mediaCacheEpoch?peekResolvedMediaSource(asset):""});
    if(enabled&&asset&&epoch===mediaCacheEpoch)void resolveMediaSource(asset).then(src=>{
      if(active&&epoch===mediaCacheEpoch)setResolved({identity,epoch,src});
    });
    const onScopeChanged=()=>{active=false;setResolved({identity,epoch,src:""})};
    window.addEventListener(MEDIA_CACHE_SCOPE_EVENT,onScopeChanged);
    return()=>{active=false;window.removeEventListener(MEDIA_CACHE_SCOPE_EVENT,onScopeChanged)};
  },[identity,epoch,enabled,asset?.src,asset?.updatedAt]);
  // A render before effects execute must not display another asset/account.
  if(epoch!==mediaCacheEpoch)return "";
  return resolved.identity===identity&&resolved.epoch===epoch?resolved.src:peekResolvedMediaSource(asset);
}

export function mediaPreloadPlan(limit = 80, constrained?: boolean) {
  const lowMemory = typeof navigator !== "undefined"
    && Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory || 8) <= 4;
  const narrow = typeof window !== "undefined" && window.matchMedia?.("(max-width: 720px)").matches;
  const isConstrained = constrained ?? Boolean(lowMemory || narrow);
  return {
    limit: Math.min(limit, isConstrained ? 16 : limit),
    workers: isConstrained ? 2 : 4,
  };
}

export async function preloadPrimaryRecordMedia(records: EventRecord[], workers = 6, posterOnly = false) {
  const current=captureMediaCacheScope();
  const unique = new Map<string, MediaAsset>();
  for (const record of records) {
    const asset = record.media.find((item) => item.kind === "poster") || (posterOnly ? undefined : record.media[0]);
    if (!asset) continue;
    const identity = mediaIdentity(asset) || `inline:${asset.id}:${asset.updatedAt || ""}`;
    if (!unique.has(identity)) unique.set(identity, asset);
  }

  const queue = Array.from(unique.values());
  let cursor = 0;
  const tasks = Array.from({ length: Math.min(Math.max(1, workers), queue.length) }, async () => {
    while (cursor < queue.length && current()) {
      const asset = queue[cursor];
      cursor += 1;
      await loadMediaImage(asset).catch(() => null);
    }
  });
  await Promise.all(tasks);
}

/** Deterministic, zero-network preload ordering shared by V2 and V3. */
export function planMediaPreload(records: Pick<EventRecord, "media">[], limit: number): MediaAsset[] {
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  if (cap === 0) return [];
  const unique = new Map<string, MediaAsset>();
  // Posters appear in the primary archive and across all collection modes.
  // Reserve the bounded initial cache budget for one poster per record first,
  // instead of filling it with ticket/seat photos from the earliest record.
  // All other assets remain accessible on demand through the same cache.
  const enqueue = (asset: MediaAsset) => {
    const identity = mediaIdentity(asset);
    if (identity && !unique.has(identity) && unique.size < cap) {
      unique.set(identity, asset);
    }
  };
  for (const record of records) {
    const poster = record.media.find(asset => asset.kind === "poster");
    if (poster) enqueue(poster);
    if (unique.size >= cap) break;
  }
  if (unique.size < cap) {
    for (const record of records) {
      for (const asset of record.media) {
        if (asset.kind !== "poster") enqueue(asset);
        if (unique.size >= cap) break;
      }
      if (unique.size >= cap) break;
    }
  }
  return Array.from(unique.values());
}

export async function preloadRecordMedia(records: EventRecord[], limit = 80) {
  const current=captureMediaCacheScope();
  const plan = mediaPreloadPlan(limit);
  const queue = planMediaPreload(records, plan.limit);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(plan.workers, queue.length) }, async () => {
    while (cursor < queue.length && current()) {
      const asset = queue[cursor];
      cursor += 1;
      await resolveMediaSource(asset).catch(() => "");
    }
  });
  await Promise.all(workers);
}

export async function loadMediaImage(asset?: MediaAsset) {
  if(!asset)return null;
  const identity=decodedIdentity(asset),epoch=mediaCacheEpoch;
  const cached=decodedImages.get(identity);
  if(cached){
    decodedImages.delete(identity);decodedImages.set(identity,cached);
    return cached.image;
  }
  const existing=pendingDecodes.get(identity);
  if(existing)return existing;
  const task=decodePool.run(()=>epoch===mediaCacheEpoch,async()=>{
    if(epoch!==mediaCacheEpoch)return null;
    const src=await resolveMediaSource(asset);
    if(!src||epoch!==mediaCacheEpoch)return null;
    const image=await new Promise<HTMLImageElement|null>(resolve=>{
      const image=new Image();
      if(!isInlineSource(src))image.crossOrigin="anonymous";
      image.decoding="async";
      let settled=false;
      const finish=(value:HTMLImageElement|null)=>{
        if(settled)return;settled=true;clearTimeout(timeout);
        image.onload=null;image.onerror=null;resolve(value);
      };
      const timeout=setTimeout(()=>{finish(null);image.src=""},20000);
      image.onload=async()=>{try{await image.decode?.()}catch{}finish(image)};
      image.onerror=()=>finish(null);
      image.src=src;
    });
    if(epoch!==mediaCacheEpoch)return null;
    if(image)retainDecoded(identity,image);
    return image;
  },null);
  pendingDecodes.set(identity,task);
  try{return await task}
  finally{if(pendingDecodes.get(identity)===task)pendingDecodes.delete(identity)}
}

// Share layout uses the same immutable identity and dimension cache as the archive.
export function mediaMeasureIdentity(asset:MediaAsset){return decodedIdentity(asset)}
export function peekMediaDimensions(asset:MediaAsset){
  return mediaDimensions.get(decodedIdentity(asset))??null;
}

/** Measure once per immutable identity, without pinning decoded bitmaps. */
export async function measureMediaImage(asset?:MediaAsset){
  if(!asset)return null;
  const identity=decodedIdentity(asset),epoch=mediaCacheEpoch;
  const cached=mediaDimensions.get(identity);
  if(cached){
    mediaDimensions.delete(identity);mediaDimensions.set(identity,cached);
    return cached;
  }
  const image=await loadMediaImage(asset);
  return image&&epoch===mediaCacheEpoch?{width:image.naturalWidth,height:image.naturalHeight}:null;
}

export async function clearPersistentMediaCache(scope = mediaCacheScope) {
  // Capture the old owner before asynchronous logout notifications can change
  // the current scope. Never erase device-only or other accounts' offline files.
  if (scope === mediaCacheScope) {
    mediaCacheEpoch += 1;
    resetObjectUrls();
  }
  if (typeof caches === "undefined") return;
  await caches.delete(await currentCacheName(scope));
}
