/** Original pixels are never modified. A bounded display crop is applied only
 * when the frame discards at most 24% of one dimension (12% on each side).
 * More extreme sources stay entirely visible over a blurred copy of themselves.
 */
export function visibleCropFraction(sourceRatio:number,frameRatio:number){
  if(!Number.isFinite(sourceRatio)||!Number.isFinite(frameRatio)||sourceRatio<=0||frameRatio<=0)return 1;
  return 1-Math.min(sourceRatio/frameRatio,frameRatio/sourceRatio);
}
export function posterDisplayMode(sourceRatio:number,frameRatio=2/3):"cover"|"backdrop"{
  return visibleCropFraction(sourceRatio,frameRatio)<=0.24?"cover":"backdrop";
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

/** Conservative symmetric plain-white top/bottom bars. The preview alone is
 * cropped, using an already-decoded image sample. White artwork touching only
 * one edge, low-texture art, or irregular padding is left alone. */
export function symmetricWhiteBars(pixels:ArrayLike<number>,size:number){
  if(size<48||pixels.length!==size*size*4)return 0;
  const row=(y:number)=>{let white=0;for(let x=0;x<size;x++){const i=(y*size+x)*4;if(pixels[i+3]>=250&&Math.min(pixels[i],pixels[i+1],pixels[i+2])>=246&&Math.max(pixels[i],pixels[i+1],pixels[i+2])-Math.min(pixels[i],pixels[i+1],pixels[i+2])<=7)white++;}return white/size;};
  let top=0,bottom=0;while(top<size*.25&&row(top)>=.98)top++;while(bottom<size*.25&&row(size-1-bottom)>=.98)bottom++;
  const bar=Math.min(top,bottom);
  if(bar<Math.ceil(size*.035)||Math.max(top,bottom)>size*.24||Math.abs(top-bottom)>size*.035)return 0;
  if([Math.ceil(size*.38),Math.floor(size*.50),Math.floor(size*.62)].filter(y=>row(y)<.75).length<2)return 0;
  return Math.max(0,bar-1)/size;
}
