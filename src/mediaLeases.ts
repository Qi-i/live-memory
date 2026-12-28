import type {EventRecord, MediaAsset} from "./domain";
type Lease = {path:string; previous:string; next:string; updatedAt:string; source:MediaAsset["source"]};
export type LeaseEdits=Map<string,Map<string,Lease>>;

// Signed URLs are leases for an existing immutable asset, not authority to
// overwrite event content or resurrect an asset removed since the read.
export function changedMediaLeases(before:EventRecord[],after:EventRecord[]):LeaseEdits {
  const byId=new Map(before.map(row=>[row.id,row]));
  const changes:LeaseEdits=new Map();
  for(const row of after){
    const old=byId.get(row.id); if(!old)continue;
    const prior=new Map(old.media.map(a=>[a.id,a]));
    for(const asset of row.media){
      const prev=prior.get(asset.id);
      if(!prev||!asset.storagePath||prev.storagePath!==asset.storagePath||
          asset.source!=="supabase"||!asset.src||asset.src===prev.src)continue;
      let entries=changes.get(row.id); if(!entries){entries=new Map();changes.set(row.id,entries);}
      entries.set(asset.id,{path:asset.storagePath,previous:prev.src,next:asset.src,updatedAt:prev.updatedAt,source:prev.source});
    }
  }
  return changes;
}
export function applyMediaLeases(current:EventRecord, changes:LeaseEdits):EventRecord {
  const entries=changes.get(current.id);
  if(!entries||current.deletedAt||!Array.isArray(current.media))return current;
  let changed=false;
  const media=current.media.map(asset=>{
    const e=entries.get(asset.id);
    if(!e||e.path!==asset.storagePath||e.previous!==asset.src||e.updatedAt!==asset.updatedAt||e.source!==asset.source)return asset;
    changed=true;return {...asset,src:e.next,source:"supabase" as const};
  });
  return changed?{...current,media}:current;
}
export function applyMediaLeasesToList(current:EventRecord[], changes:LeaseEdits):EventRecord[] {
  if(changes.size===0)return current;
  let changed=false;
  const rows=current.map(r=>{const n=applyMediaLeases(r,changes);changed||=n!==r;return n;});
  return changed?rows:current;
}
