import { useEffect, useId, useRef, useState } from "react";
import { Search, X } from "lucide-react";

export function ArchiveSearchEntry({value,onChange}:{value:string;onChange:(next:string)=>void}) {
  const [open,setOpen]=useState(false);
  const id=useId();
  const root=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    if(!open)return;
    input.current?.focus();
    const outside=(event:PointerEvent)=>{if(event.target instanceof Node&&!root.current?.contains(event.target))setOpen(false);};
    document.addEventListener("pointerdown",outside);
    return ()=>document.removeEventListener("pointerdown",outside);
  },[open]);
  const close=()=>{setOpen(false);trigger.current?.focus();};
  return <div className="archive-search-entry" ref={root}
    onBlur={event=>{if(event.relatedTarget instanceof Node&&!root.current?.contains(event.relatedTarget))setOpen(false);}}
    onKeyDown={event=>{if(event.key==="Escape"&&open){event.stopPropagation();event.preventDefault();close();}}}>
    <button ref={trigger} type="button" className="archive-search-toggle" data-active={!!value}
      aria-label={value?"搜索演出，当前关键词："+value:"搜索演出"} aria-expanded={open} aria-controls={open?id:undefined}
      onClick={()=>setOpen(v=>!v)}><Search size={16} aria-hidden="true"/><span>搜索</span>{value&&<i aria-hidden="true"/>}</button>
    {open&&<div id={id} role="search" aria-label="档案搜索" className="archive-search-panel">
      <input ref={input} type="search" aria-label="搜索真实档案" value={value}
        placeholder="演出、艺人、场馆、歌单、备注" onChange={event=>onChange(event.target.value)}
        onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();close();}}}/>
      {value&&<button type="button" aria-label="清除搜索" onMouseDown={event=>event.preventDefault()}
        onClick={()=>{onChange("");input.current?.focus();}}><X size={16} aria-hidden="true"/></button>}
    </div>}
  </div>;
}
