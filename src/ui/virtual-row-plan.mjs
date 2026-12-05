// Pure partitioning: complete corpus remains searchable, only viewport blocks mount.
export function partitionVirtualRows(rows,blockSize=12){
  const size=Math.max(1,Math.floor(blockSize)||12),blocks=[];
  for(let start=0;start<rows.length;start+=size){
    const items=rows.slice(start,start+size);
    blocks.push({start,items,key:JSON.stringify(items.map(row=>row.id))});
  }
  return blocks;
}
