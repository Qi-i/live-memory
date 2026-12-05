import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {partitionVirtualRows} from './virtual-row-plan.mjs'

type Identified={id:string}
type NearListener=(near:boolean)=>void
type ObserverPool={observer:IntersectionObserver;listeners:Map<Element,NearListener>}
// A scroll root shares one observer; the last subscriber releases it.
const observerPools=new Map<Element|null,ObserverPool>()
function nearestScrollRoot(node:Element):Element|null{
  for(let parent=node.parentElement;parent&&parent!==document.body&&parent!==document.documentElement;parent=parent.parentElement){
    if(/^(auto|scroll|overlay)$/.test(getComputedStyle(parent).overflowY))return parent
  }
  return null
}
function observeNear(node:Element,root:Element|null,listener:NearListener):()=>void{
  let pool=observerPools.get(root)
  if(!pool){
    const listeners=new Map<Element,NearListener>()
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries)listeners.get(entry.target)?.(entry.isIntersecting)
    },{root,rootMargin:'480px 0px'})
    pool={observer,listeners}
    observerPools.set(root,pool)
  }
  const active=pool
  active.listeners.set(node,listener)
  active.observer.observe(node)
  return()=>{
    if(active.listeners.get(node)!==listener)return
    active.listeners.delete(node)
    active.observer.unobserve(node)
    if(!active.listeners.size){
      active.observer.disconnect()
      if(observerPools.get(root)===active)observerPools.delete(root)
    }
  }
}
type BlockProps<T extends Identified>={items:T[];start:number;estimate:number;render:(row:T,index:number)=>ReactNode;force:boolean;layoutWidth:number;scrollRoot:Element|null}
function ViewportBlock<T extends Identified>({items,start,estimate,render,force,layoutWidth,scrollRoot}:BlockProps<T>){
  const host=useRef<HTMLDivElement>(null)
  const content=useRef<HTMLDivElement>(null)
  const [near,setNear]=useState(start===0)
  const [focused,setFocused]=useState(false)
  const measured=useRef({height:0,width:0})
  const mounted=force||near||focused
  useEffect(()=>{
    const node=host.current
    if(!node||force)return
    if(typeof IntersectionObserver==='undefined'){setNear(true);return}
    return observeNear(node,scrollRoot,setNear)
  },[force,scrollRoot])
  useLayoutEffect(()=>{
    if(!mounted||!content.current)return
    const node=content.current
    const measure=()=>{const height=node.getBoundingClientRect().height;if(height>0)measured.current={height,width:layoutWidth}}
    measure()
    if(typeof ResizeObserver==='undefined')return
    const observer=new ResizeObserver(measure);observer.observe(node)
    return()=>observer.disconnect()
  },[mounted,layoutWidth])
  return <div ref={host} className="qi-virtual-block" data-virtual-start={start} data-virtual-mounted={mounted?'true':'false'}
    style={!mounted?{minHeight:measured.current.width===layoutWidth&&measured.current.height>0?measured.current.height:items.length*estimate}:undefined}
    onFocusCapture={()=>setFocused(true)} onBlurCapture={event=>{if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setFocused(false)}}>
    {mounted?<div ref={content} className="qi-virtual-block-content">{items.map((row,i)=>render(row,start+i))}</div>:null}
  </div>
}

/** Measured block windowing: no row truncation, fixed row height, nested
 * scrolling requirement, or offscreen image subscriptions. Focused blocks
 * are pinned; users can opt out for keyboard/find-in-page/printing. */
export default function VirtualRows<T extends Identified>({rows,render,estimate=80,blockSize=12,threshold=36,fullLabel='显示全部（便于页面查找）'}:{rows:readonly T[];render:(row:T,index:number)=>ReactNode;estimate?:number;blockSize?:number;threshold?:number;fullLabel?:string}){
  const [all,setAll]=useState(false)
  const blocks=useMemo(()=>partitionVirtualRows(rows,blockSize),[rows,blockSize])
  const list=useRef<HTMLDivElement>(null)
  const [layoutWidth,setLayoutWidth]=useState(0)
  const [scrollRoot,setScrollRoot]=useState<Element|null>(null)
  const virtual=rows.length>threshold
  useLayoutEffect(()=>{
    const node=list.current
    if(!virtual||!node)return
    const update=()=>{
      setLayoutWidth(node.clientWidth)
      setScrollRoot(nearestScrollRoot(node))
    }
    update()
    window.addEventListener('resize',update)
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(update)
    observer?.observe(node)
    return()=>{observer?.disconnect();window.removeEventListener('resize',update)}
  },[virtual])
  if(!virtual)return <>{rows.map(render)}</>
  return <div ref={list} className="qi-virtual-rows">
    <div className="qi-virtual-toolbar"><span>共 {rows.length} 项</span><button type="button" onClick={()=>setAll(v=>!v)} aria-pressed={all}>{all?'恢复按需渲染':fullLabel}</button></div>
    {blocks.map(block=><ViewportBlock key={block.key} items={block.items} start={block.start} estimate={estimate} render={render} force={all} layoutWidth={layoutWidth} scrollRoot={scrollRoot}/>)}
  </div>
}
