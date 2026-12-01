import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {partitionVirtualRows} from './virtual-row-plan.mjs'

type Identified={id:string}
type BlockProps<T extends Identified>={items:T[];start:number;estimate:number;render:(row:T,index:number)=>ReactNode;force:boolean}
function ViewportBlock<T extends Identified>({items,start,estimate,render,force}:BlockProps<T>){
  const host=useRef<HTMLDivElement>(null)
  const content=useRef<HTMLDivElement>(null)
  const [near,setNear]=useState(start===0)
  const [focused,setFocused]=useState(false)
  const measured=useRef(0)
  const mounted=force||near||focused
  useEffect(()=>{
    const node=host.current
    if(!node||force)return
    if(typeof IntersectionObserver==='undefined'){setNear(true);return}
    const observer=new IntersectionObserver(entries=>{setNear(entries.some(entry=>entry.isIntersecting))},{rootMargin:'480px 0px'})
    observer.observe(node)
    return()=>observer.disconnect()
  },[force])
  useLayoutEffect(()=>{
    if(!mounted||!content.current)return
    const node=content.current
    const measure=()=>{const height=node.getBoundingClientRect().height;if(height>0)measured.current=height}
    measure()
    if(typeof ResizeObserver==='undefined')return
    const observer=new ResizeObserver(measure);observer.observe(node)
    return()=>{measure();observer.disconnect()}
  },[mounted])
  return <div ref={host} className="qi-virtual-block" data-virtual-start={start} data-virtual-mounted={mounted?'true':'false'}
    style={!mounted?{minHeight:measured.current||items.length*estimate}:undefined}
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
  if(rows.length<=threshold)return <>{rows.map(render)}</>
  return <div className="qi-virtual-rows">
    <div className="qi-virtual-toolbar"><span>共 {rows.length} 项</span><button type="button" onClick={()=>setAll(v=>!v)} aria-pressed={all}>{all?'恢复按需渲染':fullLabel}</button></div>
    {blocks.map(block=><ViewportBlock key={block.key} items={block.items} start={block.start} estimate={estimate} render={render} force={all}/>)}
  </div>
}
