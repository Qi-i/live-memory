/** Preview uses proportional cover at every aspect ratio. Originals are immutable. */
export function visibleCropFraction(sourceRatio:number,frameRatio:number){
  if(!Number.isFinite(sourceRatio)||!Number.isFinite(frameRatio)||sourceRatio<=0||frameRatio<=0)return 1;
  return 1-Math.min(sourceRatio/frameRatio,frameRatio/sourceRatio);
}
export function posterDisplayMode(sourceRatio:number,frameRatio=2/3):"cover"|"backdrop"{
  return "cover";
}

/** Prefer the modal aspect ratio of the actual sources, rather than the
 * outlier-longest one. Bucket width 0.04 tolerates minor export differences.
 */
export function dominantPosterRatio(ratios:readonly number[],fallback=2/3){
  const portrait=ratios.filter(r=>Number.isFinite(r)&&r>=0.48&&r<=0.95);
  if(!portrait.length)return fallback;
  const bins=new Map<number,number[]>();
  for(const ratio of portrait){
    const key=Math.round(ratio/0.04);
    bins.set(key,[...(bins.get(key)||[]),ratio]);
  }
  const groups=[...bins.entries()].sort((a,b)=>b[1].length-a[1].length||
    Math.abs(a[0]*0.04-fallback)-Math.abs(b[0]*0.04-fallback));
  const group=groups[0][1].sort((a,b)=>a-b);
  return Math.min(0.82,Math.max(0.59,group[Math.floor(group.length/2)]));
}

export type PreviewBounds={left:number;top:number;right:number;bottom:number};
const fullBounds:PreviewBounds={left:0,top:0,right:1,bottom:1};
/** Detect only paired, almost uniformly black or white border strips. A
 * single dark edge or dark low-contrast artwork is left intact. No file write. */
export function posterPreviewBounds(pixels:ArrayLike<number>,size:number):PreviewBounds{
 if(size<48||pixels.length!==size*size*4)return fullBounds;
 const line=(horizontal:boolean,index:number,white:boolean)=>{
  let matching=0;
  for(let j=0;j<size;j++){
   const i=(horizontal?index*size+j:j*size+index)*4;
   const min=Math.min(pixels[i],pixels[i+1],pixels[i+2]),max=Math.max(pixels[i],pixels[i+1],pixels[i+2]);
   if(pixels[i+3]>=250&&max-min<=7&&(white?min>=246:max<=10))matching++;
  }
  return matching/size;
 };
 function pair(horizontal:boolean){
   for(const white of [true,false]){
    let start=0,end=0;
    while(start<size*.25&&line(horizontal,start,white)>=.98)start++;
    while(end<size*.25&&line(horizontal,size-1-end,white)>=.98)end++;
    if(Math.min(start,end)<Math.ceil(size*.035)||Math.max(start,end)>size*.24||Math.abs(start-end)>size*.055)continue;
    // Strong border-to-art transition and non-flat central content. The
    // neighboring line may be antialiased; the following two must differ.
    if(line(horizontal,start+2,white)>=.78||line(horizontal,size-3-end,white)>=.78)continue;
    if([Math.ceil(size*.38),Math.floor(size*.50),Math.floor(size*.62)].filter(y=>line(horizontal,y,white)<.7).length<2)continue;
    return {start:start/size,end:end/size};
   }
   return {start:0,end:0};
 }
 const rows=pair(true),columns=pair(false);
 return {left:columns.start,top:rows.start,right:1-columns.end,bottom:1-rows.end};
}
/** Exact normalized bounds converted to an undistorted cover frame. Width,
 * height and offset are fractions of the viewport dimensions. */
export function posterCoverGeometry(sourceRatio:number,frameRatio:number,bounds:PreviewBounds){
 if(!Number.isFinite(sourceRatio)||!Number.isFinite(frameRatio)||sourceRatio<=0||frameRatio<=0)return null;
 const bw=bounds.right-bounds.left,bh=bounds.bottom-bounds.top;
 if(bw<=0||bh<=0)return null;
 const width=Math.max(1/bw,sourceRatio/(frameRatio*bh)),height=width*frameRatio/sourceRatio;
 return {width,height,left:.5-(bounds.left+bounds.right)/2*width,top:.5-(bounds.top+bounds.bottom)/2*height};
}
// Backward-compatible detector used by historical tests: only report
// symmetrical horizontal margin size, not the preview's original bytes.
export function symmetricWhiteBars(pixels:ArrayLike<number>,size:number){
 const bounds=posterPreviewBounds(pixels,size);return Math.min(bounds.top,1-bounds.bottom);
}
