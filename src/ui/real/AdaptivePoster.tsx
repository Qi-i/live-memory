import {useEffect,useState,type CSSProperties} from "react";
import {posterDisplayMode} from "./posterFraming";

// Sample decoded pixels only, without a second image request or a record edit.
// Cross-origin images that prohibit canvas reads retain the saved palette.
const posterTintCache=new Map<string,string|null>();
const maxPosterTintEntries=192;
function tintCard(image:HTMLImageElement){
  const card=image.closest<HTMLElement>(".v3-real-poster-card,.v3-collection-showcase-grid>article");
  if(!card)return;
  const source=image.currentSrc||image.src;
  card.style.removeProperty("--v3-cover-tint");
  if(posterTintCache.has(source)){
    const tint=posterTintCache.get(source)!;
    posterTintCache.delete(source);posterTintCache.set(source,tint);
    if(tint)card.style.setProperty("--v3-cover-tint",tint);
    return;
  }
  let tint:string|null=null;
  try{
    const canvas=document.createElement("canvas");canvas.width=24;canvas.height=24;
    const ctx=canvas.getContext("2d",{willReadFrequently:true});if(!ctx)return;
    ctx.drawImage(image,0,0,24,24);
    const pixels=ctx.getImageData(0,0,24,24).data;
    const bins=new Map<string,{r:number;g:number;b:number;weight:number}>();
    for(let i=0;i<pixels.length;i+=4){
      const [r,g,b,a]=[pixels[i],pixels[i+1],pixels[i+2],pixels[i+3]];
      if(a<200)continue;
      const spread=Math.max(r,g,b)-Math.min(r,g,b);
      const weight=1+spread/80;
      const key=[r,g,b].map(v=>Math.floor(v/48)).join(":");
      const bin=bins.get(key)||{r:0,g:0,b:0,weight:0};
      bin.r+=r*weight;bin.g+=g*weight;bin.b+=b*weight;bin.weight+=weight;bins.set(key,bin);
    }
    const best=[...bins.values()].sort((a,b)=>b.weight-a.weight)[0];if(!best)return;
    tint=`rgb(${Math.round(best.r/best.weight)} ${Math.round(best.g/best.weight)} ${Math.round(best.b/best.weight)})`;
    card.style.setProperty("--v3-cover-tint",tint);
  }catch{/* image origin may prohibit reading pixels */}
  if(source){
    posterTintCache.set(source,tint);
    if(posterTintCache.size>maxPosterTintEntries)posterTintCache.delete(posterTintCache.keys().next().value!);
  }
}

/** Fit common posters edge-to-edge. A very unusual aspect ratio retains its
 * complete primary image over a blurred extension: no empty strips, no huge cut.
 */
export function AdaptivePoster({src,alt,frameRatio=2/3,className="",priority=false,onNaturalRatio}:{
  src?:string;
  alt:string;
  frameRatio?:number;
  className?:string;
  priority?:boolean;
  onNaturalRatio?:(ratio:number)=>void;
}){
  const [naturalRatio,setNaturalRatio]=useState<number|null>(null);
  useEffect(()=>setNaturalRatio(null),[src]);
  const mode=naturalRatio===null?"cover":posterDisplayMode(naturalRatio,frameRatio);
  const style={"--v3-adaptive-frame-ratio":String(frameRatio)} as CSSProperties;
  return <span className={`v3-adaptive-poster ${className} ${mode==="backdrop"?"is-extreme":""}`}
    style={style}>
    {src?<>
      {mode==="backdrop"&&<img className="v3-adaptive-poster-backdrop" src={src} alt=""
        aria-hidden="true" loading="lazy"/>}
      <img className="v3-adaptive-poster-image" src={src} alt={alt}
        loading={priority?"eager":"lazy"} decoding="async"
        onLoad={event=>{
          const image=event.currentTarget;
          if(image.naturalWidth>0&&image.naturalHeight>0){
            tintCard(image);
            const ratio=image.naturalWidth/image.naturalHeight;
            setNaturalRatio(ratio);
            onNaturalRatio?.(ratio);
          }
        }}/>
    </>:<span className="v3-adaptive-poster-empty">暂无海报</span>}
  </span>;
}
