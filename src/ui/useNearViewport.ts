import {useEffect,useState} from "react";

// One shared observer, not one observer per archive image. Once a tile
// enters the prefetch margin it stays enabled until its component unmounts.
const listeners=new Map<Element,()=>void>();
let observer:IntersectionObserver|undefined;
function watch(node:Element,ready:()=>void){
  if(typeof IntersectionObserver==="undefined"){ready();return ()=>{}}
  observer??=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(!entry.isIntersecting)continue;
      const callback=listeners.get(entry.target);
      listeners.delete(entry.target);
      observer?.unobserve(entry.target);
      callback?.();
    }
  },{rootMargin:"320px 0px",threshold:0});
  listeners.set(node,ready);
  observer.observe(node);
  return ()=>{
    if(listeners.get(node)===ready){listeners.delete(node);observer?.unobserve(node)}
    if(!listeners.size){observer?.disconnect();observer=undefined}
  };
}
export function useNearViewport(){
  const [node,setNode]=useState<HTMLElement|null>(null);
  const [ready,setReady]=useState(false);
  useEffect(()=>{
    if(!node||ready)return;
    return watch(node,()=>setReady(true));
  },[node,ready]);
  return {ref:setNode,ready};
}
