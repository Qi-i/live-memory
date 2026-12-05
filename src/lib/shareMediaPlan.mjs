// Selection order and non-media metadata must not invalidate a poster plan.
export function buildShareMediaPlan(records,primary,identity){
  const assets=new Map();
  for(const record of records){
    const asset=primary(record);
    if(asset)assets.set(identity(asset),asset);
  }
  return {key:JSON.stringify([...assets.keys()].sort()),assets};
}
export function mergeShareDimensions(records,primary,identity,dimensions){
  return records.map(record=>{
    const asset=primary(record),size=asset&&dimensions.get(identity(asset));
    if(!asset||!size||!(size.width>0&&size.height>0)||
        (asset.width===size.width&&asset.height===size.height))return record;
    return {...record,media:record.media.map(item=>item.id===asset.id?{...item,...size}:item)};
  });
}
