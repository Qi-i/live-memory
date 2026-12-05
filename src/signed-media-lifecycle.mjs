// A link belongs to both the configured cloud client and the account epoch.
// Old async jobs retain only a retired cache and cannot publish into a new one.
export function createScopedSignedLinkCache(captureScope,limit=2048){
  const clients=new WeakMap()
  return function forClient(client){
    const previous=clients.get(client)
    if(previous?.current())return previous.links
    const current=captureScope(),entries=new Map()
    const links={
      get(key,now=Date.now()){
        if(!current())return undefined
        const entry=entries.get(key)
        if(!entry)return undefined
        if(entry.expiresAt<=now){entries.delete(key);return undefined}
        entries.delete(key);entries.set(key,entry)
        return entry
      },
      set(key,entry){
        if(!current()||!entry?.url||!Number.isFinite(entry.expiresAt)||entry.expiresAt<=Date.now())return
        entries.delete(key);entries.set(key,entry)
        while(entries.size>limit)entries.delete(entries.keys().next().value)
      }
    }
    clients.set(client,{current,links})
    return links
  }
}

export function signedLinkMatchesConnection(src,endpoint,bucket,path){
  try{
    const url=new URL(src),base=new URL(endpoint)
    const expected=decodeURIComponent(base.pathname).replace(/\/+$/,'')+'/storage/v1/object/sign/'+bucket+'/'+path
    return url.origin===base.origin&&decodeURIComponent(url.pathname)===expected&&url.searchParams.has('token')
  }catch{return false}
}

const inline=src=>/^(data|blob):/.test(src||'')
// Temporary link renewal is not a business record mutation. Only patch an
// unchanged media identity; never replace records, recreate deleted assets,
// overwrite local originals or touch record/media revisions.
export function mergeRefreshedMedia(current,before,after){
  const originals=new Map(before.map(row=>[row.id,row]))
  const renewed=new Map(after.map(row=>[row.id,new Map(row.media.map(asset=>[asset.id,asset]))]))
  let changed=false
  const next=current.map(row=>{
    const original=originals.get(row.id),links=renewed.get(row.id)
    if(!original||!links||row.deletedAt!==original.deletedAt)return row
    const oldAssets=new Map(original.media.map(asset=>[asset.id,asset]))
    let rowChanged=false
    const media=row.media.map(asset=>{
      const old=oldAssets.get(asset.id),fresh=links.get(asset.id)
      if(!old||!fresh||!asset.storagePath||asset.storagePath!==old.storagePath||asset.storagePath!==fresh.storagePath||asset.updatedAt!==old.updatedAt||asset.updatedAt!==fresh.updatedAt||asset.src!==old.src||asset.source!==old.source||inline(asset.src)||fresh.source!=='supabase'||!/^https?:\/\//.test(fresh.src)||fresh.src===asset.src&&fresh.source===asset.source)return asset
      if(row.mediaTombstones?.some(t=>t.id===asset.id&&t.deletedAt>=asset.updatedAt))return asset
      rowChanged=true
      return {...asset,src:fresh.src,source:fresh.source}
    })
    if(!rowChanged)return row
    changed=true
    return {...row,media}
  })
  return changed?next:current
}
