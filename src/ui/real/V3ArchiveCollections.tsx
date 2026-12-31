import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {CalendarDays,MapPin,Music2,Ticket,ArrowUpRight,MoreHorizontal} from "lucide-react";
import type {EventRecord,WorkspacePreferences} from "../../domain";
import {categoryLabels,primaryMedia,statusLabels,effectiveStatus} from "../../domain";
import {useCachedMediaSrc} from "../../mediaCache";
import {displayConcertTitle} from "../../core/application/eventTitle";
import {AdaptivePoster} from "./AdaptivePoster";
import {EventStatusLabel} from "../SemanticLabel";
import {groupByCity,groupByArtist,summarizeRecordedPrices,formatTicketPriceTitle,groupCalendarDays} from "./collectionMetrics";
import {groupConcertThemes} from "../../core/application/concertThemes";

export type CollectionMode="画报"|"票夹"|"票根"|"日历"|"城市/场馆"|"票价"|"汇总"|"行程"|"巡演主题";
export const collectionModes:CollectionMode[]=["画报","票夹","票根","日历","城市/场馆","票价","汇总","行程","巡演主题"];

interface Props {
  toolbarHost?:HTMLElement|null;
  mode:CollectionMode;
  records:EventRecord[];
  onOpen:(id:string)=>void;
  onOpenMenu?:(record:EventRecord,pos:{x:number;y:number})=>void;
  onEdit?:(record:EventRecord)=>void;
  onShare:(record:EventRecord)=>void;
  onShareGroup?:(records:EventRecord[],title:string)=>void;
  themeEvidence?:EventRecord[];
  onConfirmTheme?:(rows:EventRecord[],artist:string,name:string)=>Promise<void>;
  walletLayout?:WorkspacePreferences["wallet"];
  onWalletLayout?:(layout:NonNullable<WorkspacePreferences["wallet"]>)=>void;
}

/** Native V3 experiences own their layout; the old V2 archive is not mounted. */
function Artwork({record,frameRatio=2/3,natural=false}:{
  record:EventRecord;frameRatio?:number;natural?:boolean;
}){
  const asset=primaryMedia(record, ["poster"]);
  const src=useCachedMediaSrc(asset);
  const [ratio,setRatio]=useState<number|null>(null);
  const actual=ratio||(asset?.width&&asset.height?asset.width/asset.height:frameRatio);
  return <AdaptivePoster src={src} alt={record.title+"海报"}
    frameRatio={natural?Math.max(.48,Math.min(.92,actual)):frameRatio} onNaturalRatio={natural?setRatio:undefined} className="v3-collection-artwork"/>;
}
function FullBleedCover({record}:{record:EventRecord}){
  const asset=primaryMedia(record, ["poster"]);
  const src=useCachedMediaSrc(asset);
  return <div className="v3-fullbleed-poster">
    {src?<AdaptivePoster src={src} alt={record.title+"海报"} frameRatio={2/3} className="v3-fullbleed-adaptive"/>
      :<span className="v3-fullbleed-fallback">{record.title.slice(0,4)}</span>}
  </div>;
}
function StubBackdrop({record}:{record:EventRecord}){
  const asset=primaryMedia(record, ["poster"]);
  const src=useCachedMediaSrc(asset);
  return <span className="v3-stub-backdrop" aria-hidden="true">
    {src?<img src={src} alt="" decoding="async" loading="lazy"/>:null}
  </span>;
}
function Meta({record}:{record:EventRecord}){
  return <span className="v3-collection-meta">
    {record.date||"日期待补"} · {record.city||"城市待补"} · {statusLabels[effectiveStatus(record)]}
  </span>;
}
/** Single frosted glass "更多" (•••) pill + right-click context menu support. */
function Actions({record,onOpen,onOpenMenu,onEdit,onShare}:Props&{record:EventRecord}){
  return <div className="v3-collection-actions v3-floating-actions" onClick={e=>e.stopPropagation()}>
    <button type="button" className="v3-more-trigger" title="更多操作（或右键卡片）" aria-label={"更多操作 "+record.title}
      onClick={e=>{
        const rect=e.currentTarget.getBoundingClientRect();
        if(onOpenMenu){
          onOpenMenu(record,{x:rect.right,y:rect.bottom+6});
        }else{
          const host=e.currentTarget.closest<HTMLElement>("[data-v3-record-id]");
          host?.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:rect.right,clientY:rect.bottom+6}));
        }
      }}>
      <MoreHorizontal size={15} aria-hidden="true"/>
    </button>
    <button type="button" className="v3-action-sr" onClick={()=>onOpen(record.id)}>详情</button>
    {onEdit&&<button type="button" className="v3-action-sr" onClick={()=>onEdit(record)}>编辑</button>}
    <button type="button" className="v3-action-sr" onClick={()=>onShare(record)}>分享</button>
  </div>;
}
function Showcase({records,onOpen,onOpenMenu,onEdit,onShare}:Omit<Props,"mode">){
  return <section className="v3-collection v3-collection-showcase" aria-label="画报视图">
    <div className="v3-collection-showcase-grid">
      {records.map(record=><article key={record.id} className="v3-interactive-card"
        data-v3-record-id={record.id}
        style={{"--ticket-a":record.colors[0],"--ticket-b":record.colors[1]} as CSSProperties}
        onClick={()=>onOpen(record.id)}>
        <Actions record={record} onOpen={onOpen} onOpenMenu={onOpenMenu} onEdit={onEdit} onShare={onShare} records={records} mode="画报"/>
        <button type="button" className="v3-collection-showcase-image"
          aria-label={"查看 "+record.title} onClick={e=>{e.stopPropagation();onOpen(record.id);}}>
          <Artwork record={record} natural/>
        </button>
      </article>)}
    </div>
  </section>;
}
const walletRatios=["2/3","3/4","4/5","1/1","3/2"] as const;
type WalletRatio=typeof walletRatios[number];
const walletColumns=["auto","2","3","4","5","6","7","8","9","10","11","12"] as const;
type WalletColumns=typeof walletColumns[number];
const walletLayoutKey="live-memory-v3-wallet-layout";
function readWalletLayout():{ratio:WalletRatio;columns:WalletColumns}{
  try{
    const saved=JSON.parse(localStorage.getItem(walletLayoutKey)||"{}");
    return {ratio:walletRatios.includes(saved?.ratio)?saved.ratio:"4/5",
      columns:walletColumns.includes(saved?.columns)?saved.columns:"auto"};
  }catch{return {ratio:"4/5",columns:"auto"};}
}
function DisplayMenu({children,onCapture}:{children?:ReactNode;onCapture:()=>void}){
  const ref=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    const close=(e:PointerEvent)=>{if(ref.current?.open&&!ref.current.contains(e.target as Node))ref.current.open=false;};
    document.addEventListener("pointerdown",close);return()=>document.removeEventListener("pointerdown",close);
  },[]);
  return <details ref={ref} className="v3-collection-display-menu" onKeyDown={e=>{if(e.key==="Escape"&&ref.current?.open){e.stopPropagation();ref.current.open=false;ref.current.querySelector("summary")?.focus();}}}>
    <summary aria-label="显示选项">显示</summary>
    <div className="v3-collection-display-panel">{children}
      <button type="button" aria-label="纯净截图展示" onClick={()=>{if(ref.current)ref.current.open=false;onCapture();}}>隐藏工具栏截图</button>
    </div>
  </details>;
}
/** Vertical Digital Pass Deck (Apple Wallet metaphor — clearly distinct from horizontal Stubs). */
function Wallet({records,onOpen,onOpenMenu,onEdit,onShare,presentation=false,walletLayout,onWalletLayout,toolbarHost,onCapture}:Omit<Props,"mode">&{presentation?:boolean;onCapture:()=>void}){
  const [localLayout,setLocalLayout]=useState(readWalletLayout);
  const [compact,setCompact]=useState(()=>{try{return localStorage.getItem("live-memory-wallet-compact")==="1"}catch{return false}});
  function setCompactView(next:boolean){setCompact(next);try{localStorage.setItem("live-memory-wallet-compact",next?"1":"0")}catch{/* storage optional */}}
  const layout=walletLayout||localLayout;
  const setLayout=(update:(current:typeof layout)=>typeof layout)=>{
    const next=update(layout);setLocalLayout(next);
    if(onWalletLayout)onWalletLayout(next);
    else try{localStorage.setItem(walletLayoutKey,JSON.stringify(next));}catch{}
  };
  const columns=layout.columns==="auto"?0:Number(layout.columns);
  const style={"--v3-wallet-cover-ratio":layout.ratio,
    "--v3-wallet-track-min":columns?`max(144px, calc((100% - ${(columns-1)*16}px) / ${columns}))`:"228px"} as CSSProperties;
  return <section className="v3-collection v3-wallet-deck" aria-label="票夹视图">
    {!presentation&&toolbarHost&&createPortal(<div className="v3-wallet-layout-controls" aria-label="票夹布局">
      <div className="v3-wallet-view-switch" role="group" aria-label="票夹样式">
        <button type="button" aria-label="海报票夹" aria-pressed={!compact} onClick={()=>setCompactView(false)}>海报</button>
        <button type="button" aria-label="紧凑票夹" aria-pressed={compact} onClick={()=>setCompactView(true)}>紧凑</button>
      </div>
      <DisplayMenu onCapture={onCapture}>
      {!compact&&<><label>封面比例<select aria-label="票夹封面比例" value={layout.ratio} onChange={e=>setLayout(current=>({...current,ratio:e.target.value as WalletRatio}))}>
        {walletRatios.map(ratio=><option key={ratio} value={ratio}>{ratio.replace("/",":")}</option>)}
      </select></label>
      <label>每行数量<select aria-label="票夹每行数量" value={layout.columns} onChange={e=>setLayout(current=>({...current,columns:e.target.value as WalletColumns}))}>
        {walletColumns.map(count=><option key={count} value={count}>{count==="auto"?"自动":count+" 张"}</option>)}
      </select></label></>}
      </DisplayMenu>
    </div>,toolbarHost)}
    {compact?<div className="v3-wallet-compact-list">{records.map(record=><button type="button" key={record.id} data-v3-record-id={record.id} className="v3-wallet-compact-row" style={{"--ticket-a":record.colors[0]} as CSSProperties} onClick={()=>{if(!presentation)onOpen(record.id)}}>
      <strong>{displayConcertTitle(record.title,record.city)}</strong>
      <span className="v3-wallet-row-time">{[record.date,record.time].filter(Boolean).join(" · ")}</span>
      <span className="v3-wallet-row-place">{[record.city,record.venue,record.seat].filter(Boolean).join(" · ")}</span>
      <span className="v3-wallet-row-price">{record.price!=null?`¥${record.price.toLocaleString("zh-CN")}`:""}{!presentation&&<span aria-hidden="true"> ›</span>}</span>
    </button>)}</div>:<div className="v3-collection-wallet-grid" style={style}>
      {records.map(record=><article className="v3-collection-wallet v3-wallet-pass v3-interactive-card" key={record.id}
        data-v3-record-id={record.id}
        onClick={()=>onOpen(record.id)}
        style={{"--ticket-a":record.colors[0],"--ticket-b":record.colors[1]} as CSSProperties}>
        <StubBackdrop record={record}/>
        <Actions record={record} onOpen={onOpen} onOpenMenu={onOpenMenu} onEdit={onEdit} onShare={onShare} records={records} mode="票夹"/>
        <div className="v3-collection-wallet-cover v3-wallet-pass-art">
          <Artwork record={record} frameRatio={Number(layout.ratio.split("/")[0])/Number(layout.ratio.split("/")[1])}/>
          <span className="v3-wallet-pass-pill">{categoryLabels[record.category]} <EventStatusLabel status={effectiveStatus(record)}/></span>
        </div>
        <div className="v3-collection-wallet-info v3-wallet-pass-body">
          <h3>{displayConcertTitle(record.title,record.city)}</h3>
          <p className="v3-card-artist">{record.artists.join(" · ")||"艺人待补"}</p>
          <div className="v3-wallet-pass-meta">
            <span><CalendarDays size={12}/>{record.date||"日期待补"}</span>
            <span><MapPin size={12}/>{record.venue||record.city||"场馆待补"}</span>
          </div>
          <div className="v3-wallet-pass-divider" aria-hidden="true"/>
          <div className="v3-card-foot-bar">
            <span className="v3-card-seat"><Ticket size={12}/>{record.seat||"未记座位"}</span>
            {typeof record.price==="number"&&record.price>=0
              ?<strong className="v3-collection-wallet-price">¥{record.price.toLocaleString("zh-CN")}</strong>
              :<span className="v3-wallet-pass-noprice">—</span>}
          </div>
        </div>
      </article>)}
    </div>}
  </section>;
}
/** A compact keepsake: artwork, performance identity and the original seat/price. */
function Stubs({records,onOpen,onOpenMenu,onEdit,onShare}:Omit<Props,"mode">){
  return <section className="v3-collection v3-stubs-deck" aria-label="票根视图">
    <div className="v3-collection-stubs">
      {records.map(record=><article key={record.id} className="v3-collection-stub v3-interactive-card"
        data-v3-record-id={record.id}
        onClick={()=>onOpen(record.id)}
        style={{"--ticket-a":record.colors[0],"--ticket-b":record.colors[1]} as CSSProperties}>
        <Actions record={record} onOpen={onOpen} onOpenMenu={onOpenMenu} onEdit={onEdit} onShare={onShare} records={records} mode="票根"/>
        <div className="v3-collection-stub-cover"><FullBleedCover record={record}/></div>
        <div className="v3-collection-stub-main">
          <span className="v3-card-badge">{categoryLabels[record.category]} <EventStatusLabel status={effectiveStatus(record)}/></span>
          <h3><button type="button" className="v3-stub-open" onClick={event=>{event.stopPropagation();onOpen(record.id);}}>{displayConcertTitle(record.title,record.city)}</button></h3>
          {record.artists.length>0&&<p className="v3-card-artist">{record.artists.join(" · ")}</p>}
          <dl>
            <div><dt>日期</dt><dd>{[record.date,record.time].filter(Boolean).join(" ")||"待补"}</dd></div>
            <div><dt>场馆</dt><dd>{[record.city,record.venue].filter(Boolean).join(" · ")||"待补"}</dd></div>
          </dl>
          {(record.seat||record.price!=null)&&<div className="v3-card-foot-bar">
            {record.seat&&<span className="v3-card-seat"><Ticket size={12} aria-hidden="true"/>{record.seat}</span>}
            {record.price!=null&&<strong className="v3-stub-price">¥{record.price.toLocaleString("zh-CN")}</strong>}
          </div>}
        </div>
      </article>)}
    </div>
  </section>;
}
const calendarKey=(year:number,month:number)=>year+"-"+String(month).padStart(2,"0");
const currentCalendarMonth=()=>{const now=new Date();return calendarKey(now.getFullYear(),now.getMonth()+1);};
function Calendar({records,onOpen}:Pick<Props,"records"|"onOpen">){
  const months=useMemo(()=>{
    const map=new Map<string,EventRecord[]>();
    for(const row of records){
      if(!/^\d{4}-(0[1-9]|1[0-2])-\d\d$/.test(row.date))continue;
      const key=row.date.slice(0,7);
      if(!map.has(key))map.set(key,[]);
      map.get(key)!.push(row);
    }
    return map;
  },[records]);
  const [selectedMonth,setSelectedMonth]=useState(()=>[...months.keys()].reduce((latest,key)=>latest>key?latest:key,"")||currentCalendarMonth());
  const [period,setPeriod]=useState<"month"|"year">("month");
  const [picked,setPicked]=useState("");
  const [jump,setJump]=useState("");
  const [jumpError,setJumpError]=useState("");
  const monthHeading=useRef<HTMLHeadingElement>(null);
  const focusMonthHeading=useRef(false);
  const [year,month]=selectedMonth.split("-").map(Number);
  const start=new Date(year,month-1,1);
  const offset=(start.getDay()+6)%7;
  const days=new Date(year,month,0).getDate();
  const cells=Math.ceil((offset+days)/7)*7;
  const grouped=useMemo(()=>groupCalendarDays(records,selectedMonth),[records,selectedMonth]);
  const agenda=useMemo(()=>records.filter(record=>record.date.startsWith(selectedMonth))
    .slice().sort((a,b)=>a.date.localeCompare(b.date)||(a.time||"").localeCompare(b.time||"")||a.title.localeCompare(b.title)),
    [records,selectedMonth]);
  const selectedDay=agenda.some(record=>record.date===picked)?picked:"";
  const visibleAgenda=selectedDay?agenda.filter(record=>record.date===selectedDay):agenda;
  const years=[...new Set([...months.keys(),selectedMonth,currentCalendarMonth()].map(key=>Number(key.slice(0,4))))].sort((a,b)=>b-a);
  const yearCount=Array.from({length:12},(_,i)=>months.get(calendarKey(year,i+1))?.length??0).reduce((a,b)=>a+b,0);
  useEffect(()=>{if(period==="month"&&focusMonthHeading.current){focusMonthHeading.current=false;monthHeading.current?.focus({preventScroll:true});}},[period]);
  function chooseMonth(value:string){setPicked("");setJump("");setJumpError("");setSelectedMonth(value);}
  function drillDown(value:string){chooseMonth(value);focusMonthHeading.current=true;setPeriod("month");}
  function move(delta:number){
    if(period==="year"){if(year+delta>=1000&&year+delta<=9999)chooseMonth(calendarKey(year+delta,month));return;}
    const next=new Date(year,month-1+delta,1);
    if(next.getFullYear()>=1000&&next.getFullYear()<=9999)chooseMonth(calendarKey(next.getFullYear(),next.getMonth()+1));
  }
  function submitJump(){
    const value=jump.trim().replace(/\s/g,"");
    const ym=value.match(/^(\d{4})(?:[-/.]|年)(\d{1,2})月?$/);
    if(ym&&Number(ym[1])>=1000&&Number(ym[2])>=1&&Number(ym[2])<=12){
      const target=calendarKey(Number(ym[1]),Number(ym[2]));
      if(period==="year")drillDown(target);else chooseMonth(target);
    }else if(/^\d{4}$/.test(value)&&Number(value)>=1000){
      chooseMonth(calendarKey(Number(value),month));setPeriod("year");
    }else setJumpError("请输入有效年份或年月，如 2025 或 2025-8。");
  }
  return <section className="v3-collection v3-collection-calendar" aria-label="日历视图">
    <header className="v3-calendar-header"><h2>演出日历</h2>
      <div className="v3-calendar-period-picker" role="group" aria-label="日历范围">
        <button type="button" aria-pressed={period==="month"} onClick={()=>setPeriod("month")}>月视图</button>
        <button type="button" aria-pressed={period==="year"} onClick={()=>setPeriod("year")}>年视图</button>
      </div>
    </header>
    <div className="v3-calendar-toolbar">
      <div className="v3-collection-month-nav">
        <button type="button" onClick={()=>move(-1)} aria-label={period==="year"?"上一年":"上个月"}>‹</button>
        <label className="v3-calendar-select"><select aria-label="选择演出年份" value={year} onChange={e=>chooseMonth(calendarKey(Number(e.target.value),month))}>
          {years.map(y=><option key={y} value={y}>{y} 年</option>)}
        </select></label>
        {period==="month"&&<label className="v3-calendar-select"><select aria-label="选择演出月份" value={month} onChange={e=>chooseMonth(calendarKey(year,Number(e.target.value)))}>
          {Array.from({length:12},(_,i)=><option key={i+1} value={i+1}>{i+1} 月</option>)}
        </select></label>}
        <button type="button" onClick={()=>move(1)} aria-label={period==="year"?"下一年":"下个月"}>›</button>
        <button type="button" onClick={()=>chooseMonth(currentCalendarMonth())}>{period==="year"?"今年":"本月"}</button>
      </div>
      <form className="v3-calendar-jump" onSubmit={e=>{e.preventDefault();submitJump();}}>
        <input aria-label="输入年份或年月" placeholder="YYYY / YYYY-MM" maxLength={12} value={jump}
          aria-invalid={!!jumpError} onChange={e=>{setJump(e.target.value);setJumpError("");}}/>
        <button type="submit">跳转</button>
      </form>
    </div>
    {jumpError&&<p className="v3-calendar-jump-error" role="alert">{jumpError}</p>}
    {period==="year"?<section className="v3-year-overview" aria-label={year+"年演出日历"}>
      <h3>{year}年演出 <small>{yearCount} 场</small></h3>
      <div className="v3-calendar-year-grid">
        {Array.from({length:12},(_,i)=>{
          const index=i+1,key=calendarKey(year,index),events=months.get(key)||[];
          const days=new Date(year,index,0).getDate(),start=(new Date(year,index-1,1).getDay()+6)%7;
          const activeDays=new Set(events.map(row=>Number(row.date.slice(8,10))));
          return <button key={key} type="button" className="v3-year-month" data-active={events.length>0}
            aria-label={year+"年"+index+"月，"+events.length+"场演出"} onClick={()=>drillDown(key)}>
            <span className="v3-year-month-title"><strong>{index} 月</strong><small>{events.length?events.length+" 场":"无演出"}</small></span>
            <span className="v3-year-days" aria-hidden="true">
              {Array.from({length:42},(_,n)=>{
                const day=n-start+1,inMonth=day>=1&&day<=days;
                return <i key={n} data-day={inMonth} data-active={inMonth&&activeDays.has(day)}>{inMonth?day:""}</i>;
              })}
            </span>
          </button>;
        })}
      </div>
    </section>:<div className="v3-calendar-spread">
    <div className="v3-collection-calendar-grid" role="grid" aria-label={selectedMonth+" 演出日历"}>
      {["一","二","三","四","五","六","日"].map(day=><span className="v3-collection-calendar-weekday" key={day}>{day}</span>)}
      {Array.from({length:cells},(_,index)=>{
        const day=index-offset+1;
        const active=day>=1&&day<=days;
        const events=active?grouped.get(day)||[]:[];
        const date=selectedMonth+"-"+String(day).padStart(2,"0");
        return <div className={events.length?"has-events":active?"":"outside-month"} key={index} role="gridcell">
          {active&&(events.length?<button type="button" className="v3-calendar-day" aria-pressed={selectedDay===date}
            aria-label={month+"月"+day+"日，"+events.length+"场演出"} onClick={()=>setPicked(selectedDay===date?"":date)}>
            <time dateTime={date}>{day}</time><span>{events.length===1?events[0].title:events.length+" 场演出"}</span></button>
            :<time dateTime={date}>{day}</time>)}
        </div>;
      })}
    </div>
    <div className="v3-collection-calendar-agenda" aria-label="本月演出列表">
      <div className="v3-agenda-heading" aria-live="polite"><h3 ref={monthHeading} tabIndex={-1}>{month}月{selectedDay?Number(selectedDay.slice(-2))+"日":""}演出 <small>{visibleAgenda.length} 场</small></h3>
        {selectedDay&&<button type="button" onClick={()=>setPicked("")}>查看整月</button>}</div>
      {agenda.length===0?<p className="v3-collection-agenda-empty">本月还没有演出记录</p>:
        visibleAgenda.map(record=><button key={record.id} type="button" data-v3-record-id={record.id}
          onClick={()=>onOpen(record.id)} className="v3-collection-agenda-item">
          <span className="v3-collection-agenda-date"><b>{Number(record.date.slice(-2))}</b>
            <small>{record.time||"日"}</small></span>
          <span className="v3-calendar-poster"><Artwork record={record}/></span>
          <span className="v3-collection-agenda-copy">
            <strong>{displayConcertTitle(record.title,record.city)}</strong>
            <small>{[record.city,record.venue].filter(Boolean).join(" · ")||"地点待补"}</small>
          </span>
          <ArrowUpRight size={18}/>
        </button>)}
    </div>
    </div>}
  </section>;
}
// CSS multi-columns can leave entire desktop columns unused when one group is tall.
// Place each intrinsic-height group on the next available grid track in DOM order.
function useCatalogShelves(){
  const root=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const host=root.current;if(!host||typeof ResizeObserver==="undefined")return;
    const nodes=new Set<HTMLElement>();
    const measure=(el:HTMLElement)=>{const span=String(Math.ceil((el.getBoundingClientRect().height+12)/4));if(el.style.getPropertyValue("--catalog-span")!==span)el.style.setProperty("--catalog-span",span);};
    const sizes=new ResizeObserver(entries=>entries.forEach(({target})=>measure(target as HTMLElement)));
    const sync=()=>{for(const item of nodes)if(item.parentElement!==host){sizes.unobserve(item);nodes.delete(item);}
      for(const child of host.children){const item=child as HTMLElement;if(!nodes.has(item)){nodes.add(item);sizes.observe(item);measure(item);}}};
    host.dataset.packed="true";sync();const children=new MutationObserver(sync);children.observe(host,{childList:true});
    return()=>{sizes.disconnect();children.disconnect();delete host.dataset.packed;};
  },[]);
  return root;
}
function Places({records,onOpen}:Pick<Props,"records"|"onOpen">){
  const shelves=useCatalogShelves();
  const groups=useMemo(()=>groupByCity(records).map(([city,rows])=>[city,[...rows].sort((a,b)=>b.date.localeCompare(a.date)||a.title.localeCompare(b.title,"zh"))] as const),[records]);
  const [expanded,setExpanded]=useState<Set<string>>(()=>new Set());
  const toggle=(city:string)=>setExpanded(prev=>{const next=new Set(prev);if(next.has(city))next.delete(city);else next.add(city);return next;});
  return <section className="v3-collection" aria-label="城市场馆视图">
    <header><h2>城市与场馆</h2><p>{groups.length} 座城市 · {records.length} 场演出</p></header>
    <div ref={shelves} className="v3-collection-places-grid">
      {groups.map(([city,items])=><article key={city}
        style={{"--ticket-a":items[0]?.colors?.[0]} as CSSProperties}>
        <header><MapPin size={16}/><h3>{city}</h3><strong>{items.length} 场</strong></header>
        <p>{new Set(items.map(r=>r.venue.trim()).filter(Boolean)).size} 个场馆 · 最近 {items[0]?.date||"日期待补"}</p>
        <div className="v3-city-shows">{(expanded.has(city)?items:items.slice(0,3)).map(record=><button type="button" key={record.id} data-v3-record-id={record.id} onClick={()=>onOpen(record.id)}>
          <strong>{displayConcertTitle(record.title,record.city)}</strong><small><time dateTime={record.date}>{record.date}</time>{record.venue&&" · "+record.venue}</small></button>)}</div>
        {items.length>3&&<button type="button" className="v3-city-toggle" aria-expanded={expanded.has(city)} onClick={()=>toggle(city)}>{expanded.has(city)?"收起场次":"展开其余 "+(items.length-3)+" 场"}</button>}
      </article>)}
    </div>
  </section>;
}
function Costs({records,onOpen}:Pick<Props,"records"|"onOpen">){
  const priceSummary=useMemo(()=>summarizeRecordedPrices(records),[records]);
  const [priceOrder,setPriceOrder]=useState("high");
  const ranked=useMemo(()=>[...records].sort((a,b)=>priceOrder==="date"?b.date.localeCompare(a.date):priceOrder==="low"?(a.price??Infinity)-(b.price??Infinity):(b.price??-1)-(a.price??-1)),[records,priceOrder]);
  const max=Math.max(1,...records.map(r=>r.price??0));
  const format=(n:number)=>"¥"+n.toLocaleString("zh-CN",{maximumFractionDigits:2});
  return <section className="v3-collection" aria-label="票价视图">
    <header><h2>票价记录</h2><p>已填写的票面金额</p></header>
    <div className="v3-collection-cost-totals">
      <article><small>已记录票价合计</small><strong>{format(priceSummary.total)}</strong></article>
      <article><small>有票价的场次</small><strong>{priceSummary.count}</strong></article>
      <article><small>平均票价</small><strong>{priceSummary.count?format(priceSummary.total/priceSummary.count):"—"}</strong></article>
      <article><small>未填写价格</small><strong>{priceSummary.missing}</strong></article>
    </div>
    <label className="v3-collection-local-filter">票价排序 <select aria-label="票价视图排序" value={priceOrder} onChange={e=>setPriceOrder(e.target.value)}><option value="high">从高到低</option><option value="low">从低到高</option><option value="date">按日期</option></select></label>
    <div className="v3-collection-cost-list v3-cost-ranked">
      {ranked.map(record=><button key={record.id} type="button" data-v3-record-id={record.id} onClick={()=>onOpen(record.id)}>
        <time>{record.date}</time><strong>{formatTicketPriceTitle(record)}</strong>
        <i className="v3-price-track" aria-hidden="true"><b style={{width:Math.max(0,100*(record.price??0)/max)+"%"}}/></i>
        <span>{typeof record.price==="number"?format(record.price):"票价未记录"}</span>
      </button>)}
    </div>
  </section>;
}
function Summary({records,onOpen}:Pick<Props,"records"|"onOpen">){
  const [dimension,setDimension]=useState<"艺人"|"城市"|"类型"|"标签">("艺人");
  const artists=useMemo(()=>{
    if(dimension==="艺人")return groupByArtist(records);
    if(dimension==="城市")return groupByCity(records);
    const groups=new Map<string,EventRecord[]>();
    for(const r of records)for(const label of new Set(dimension==="类型"?[categoryLabels[r.category]]:r.tags.filter(Boolean)))groups.set(label,[...(groups.get(label)||[]),r]);
    return [...groups].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0],"zh"));
  },[records,dimension]);
  return <section className="v3-collection" aria-label="艺人汇总视图">
    <header><h2>艺人与现场汇总</h2><p>按{dimension}汇总 · {artists.length} 组</p></header>
    <div className="v3-summary-dimensions" role="group" aria-label="汇总维度">{(["艺人","城市","类型","标签"] as const).map(item=><button key={item} type="button" aria-pressed={dimension===item} onClick={()=>setDimension(item)}>{item}</button>)}</div>
    <div className="v3-collection-summary-grid">
      {artists.map(([artist,shows])=><article key={artist}
        style={{"--ticket-a":shows[0]?.colors?.[0]} as CSSProperties}>
        <div className="v3-collection-summary-art"><Artwork record={shows[0]}/></div>
        <div className="v3-collection-summary-content">
          <span><Music2 size={14}/> {dimension} · {shows.length} 场</span>
          <h3>{artist}</h3>
          <p>{new Set(shows.map(r=>r.city).filter(Boolean)).size} 座城市 · 最近 {shows[0]?.date}</p>
          <div>{shows.map(show=><button type="button" key={show.id} data-v3-record-id={show.id} onClick={()=>onOpen(show.id)}>
            <span>{show.title}</span><small>{show.date}</small>
          </button>)}</div>
        </div>
      </article>)}
    </div>
  </section>;
}
function Itinerary({records,onOpen}:Pick<Props,"records"|"onOpen">){
  const [tab,setTab]=useState<"planned"|"wish">("planned");
  const today=new Date();const dateKey=[today.getFullYear(),String(today.getMonth()+1).padStart(2,"0"),String(today.getDate()).padStart(2,"0")].join("-");
  const planned=records.filter(r=>effectiveStatus(r)==="planned").sort((a,b)=>(a.date||"9999").localeCompare(b.date||"9999"));
  const wishes=records.filter(r=>effectiveStatus(r)==="wish");
  const list=tab==="planned"?planned:wishes;
  return <section className="v3-collection v3-itinerary" aria-label="行程视图">
    <header><h2>下一场现场</h2></header>
    <div className="v3-summary-dimensions" role="group" aria-label="行程分类"><button type="button" aria-pressed={tab==="planned"} onClick={()=>setTab("planned")}>待看 · {planned.length}</button><button type="button" aria-pressed={tab==="wish"} onClick={()=>setTab("wish")}>想看 · {wishes.length}</button></div>
    {!list.length&&<p className="v3-collection-empty">暂无{tab==="planned"?"待看行程":"想看记录"}</p>}
    <div className="v3-itinerary-list">{list.map(record=>{
      const dated=/^\d{4}-\d{2}-\d{2}$/.test(record.date);
      const days=dated?Math.round((Date.parse(record.date)-Date.parse(dateKey))/86400000):null;
      return <button type="button" key={record.id} data-v3-record-id={record.id}
        style={{"--ticket-a":record.colors[0]} as CSSProperties}
        onClick={()=>onOpen(record.id)}>
        <div className="v3-itinerary-date"><small>{dated?record.date.slice(0,7):"日期待定"}</small><b>{dated?record.date.slice(8):"—"}</b>{days!==null&&<span>{days>0?"还有 "+days+" 天":days===0?"今天":"日期已过"}</span>}</div>
        <Artwork record={record}/><div className="v3-itinerary-copy"><strong>{displayConcertTitle(record.title,record.city)}</strong><small>{record.artists.join(" · ")}</small><span><MapPin size={14}/>{[record.city,record.venue].filter(Boolean).join(" · ")||"地点待定"}</span><small>{[record.time,record.seat].filter(Boolean).join(" · ")}</small></div><span className="v3-itinerary-price">{record.price!=null?"¥"+record.price.toLocaleString("zh-CN"):""}</span>
      </button>
    })}</div>
  </section>;
}
function TourThemes({records,onOpen,onEdit,onShareGroup,themeEvidence,onConfirmTheme}:Omit<Props,"mode"|"onShare"|"onOpenMenu">){
  const shelves=useCatalogShelves();
  const [expanded,setExpanded]=useState<Set<string>>(()=>new Set());
  const [artist,setArtist]=useState("");
  const concertArtists=useMemo(()=>[...new Set(records.filter(r=>r.category==="concert"&&!r.deletedAt).flatMap(r=>r.artists.map(a=>a.trim()).filter(Boolean)))].sort((a,b)=>a.localeCompare(b,"zh")),[records]);
  const selectedArtist=concertArtists.includes(artist)?artist:"";
  const groups=useMemo(()=>groupConcertThemes(selectedArtist?records.filter(r=>r.artists.some(a=>a.trim()===selectedArtist)):records,themeEvidence||records),[records,themeEvidence,selectedArtist]);
  const [pendingOnly,setPendingOnly]=useState(false);
  const [correction,setCorrection]=useState<{key:string;name:string;rows:EventRecord[];artist:string}|null>(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const pending=(key:string)=>key==="unknown"||key.startsWith("unknown:");
  const shown=groups.filter(group=>!pendingOnly||group.themes.some(t=>pending(t.key)));
  return <section className="v3-collection v3-tour-collection" aria-label="巡演主题视图">
    <div className="v3-tour-topbar">
      <div className="v3-tour-filters">
        <label className="v3-collection-local-filter">艺人<select aria-label="巡演艺人" value={selectedArtist} onChange={e=>setArtist(e.target.value)}><option value="">全部艺人</option>{concertArtists.map(name=><option key={name}>{name}</option>)}</select></label>
        <button className="v3-tour-button" type="button" aria-pressed={pendingOnly} onClick={()=>setPendingOnly(value=>!value)}>待确认</button>
        <span className="v3-tour-result">{new Set(shown.flatMap(g=>g.themes.filter(t=>!pendingOnly||pending(t.key)).flatMap(t=>t.records.map(r=>r.id)))).size} 场演出</span>
      </div>
    </div>
    {error&&<p role="alert">{error}</p>}
    {!shown.length&&<p className="v3-collection-empty">{pendingOnly?"暂无待确认主题":"暂无已填写艺人的演唱会档案"}</p>}
    <div ref={shelves} className="v3-tour-catalog">{shown.map(group=><section className={`v3-tour-artist${!pendingOnly&&(group.records.length>3||group.themes.length>1)?" has-extended":""}`} key={group.artist}>
      <div className="v3-tour-artist-heading"><h3>{group.artist}</h3><small>{group.records.length} 场</small>
        {onShareGroup&&group.themes.length>1&&<button className="v3-tour-button" type="button" onClick={()=>onShareGroup(group.records,group.artist+" · 我的现场")}>分享全部</button>}</div>
      <div className="v3-tour-grid">{group.themes.filter(t=>!pendingOnly||pending(t.key)).map(theme=>{
        const lead=theme.records.find(record=>Boolean(primaryMedia(record,["poster"])))||theme.records[0];
        const multiple=theme.records.length>1;
        const cities=[...new Set(theme.records.map(record=>record.city).filter(Boolean))];
        const shortPlace=[lead.city,lead.venue].filter(Boolean).join(" · ");
        const correctionKey=JSON.stringify([group.artist,theme.key]);
        const editingTheme=correction?.key===correctionKey;
        const canConfirm=Boolean(onConfirmTheme&&!group.shared&&!pending(theme.key)&&theme.records.every(r=>r.artists.length===1));
        const chooseCorrection=()=>{
          setError("");
          setCorrection({key:correctionKey,name:theme.name,rows:theme.records,artist:group.artist});
        };
        return <article key={theme.key} className="v3-tour-card">
        <div className="v3-tour-identity">
          <button className="v3-tour-cover" type="button" onClick={()=>onOpen(lead.id)} aria-label={"查看 "+lead.title}><Artwork record={lead}/></button>
          <div className="v3-tour-heading"><h4>{theme.name}</h4>
            {multiple?<p>{theme.records.length} 场{cities.length>0&&" · "+cities.length+" 座城市"}</p>:
              <button className="v3-tour-show v3-tour-single" type="button" data-v3-record-id={lead.id} aria-label={"查看场次 "+lead.title} onClick={()=>onOpen(lead.id)}><span>{shortPlace||"地点待补"}</span><time dateTime={lead.date}>{lead.date||"日期待补"}</time></button>}
            <div className="v3-tour-actions">
              {pending(theme.key)&&<small className="v3-tour-pending">待确认</small>}
              {group.shared&&<small>{[...new Set(theme.records.flatMap(r=>r.artists))].join(" · ")}</small>}
              {onShareGroup&&<button className="v3-tour-button" type="button" onClick={()=>onShareGroup(theme.records,group.artist+" · "+theme.name)}>分享主题</button>}
              {onEdit&&!multiple&&<button className="v3-tour-button" type="button" onClick={()=>onEdit(lead)}>编辑</button>}
              {!multiple&&canConfirm&&!editingTheme&&<button className="v3-tour-button" type="button" disabled={saving} onClick={chooseCorrection}>更改主题</button>}
            </div>
          </div>
        </div>
        {multiple&&<ul className="v3-tour-sessions" aria-label={theme.name+"场次"}>{(expanded.has(correctionKey)?theme.records:theme.records.slice(0,5)).map(r=><li key={r.id}>
          <button className="v3-tour-show" type="button" data-v3-record-id={r.id} onClick={()=>onOpen(r.id)} aria-label={"查看 "+r.city+" "+r.date+" "+r.title}><span>{r.city||"地点待补"}{r.venue&&<small>{r.venue}</small>}</span><time dateTime={r.date}>{r.date||"日期待补"}</time></button>
        </li>)}</ul>}
        {theme.records.length>5&&<button type="button" className="v3-city-toggle" aria-expanded={expanded.has(correctionKey)} onClick={()=>setExpanded(current=>{const next=new Set(current);if(next.has(correctionKey))next.delete(correctionKey);else next.add(correctionKey);return next;})}>{expanded.has(correctionKey)?"收起场次":"展开其余 "+(theme.records.length-5)+" 场"}</button>}
        {((onEdit&&multiple)||(canConfirm&&(multiple||editingTheme)))&&<div className="v3-tour-footer-tools">
          {onEdit&&multiple&&<details className="v3-tour-corrections"><summary>编辑场次</summary>{theme.records.map(r=><button className="v3-tour-button" type="button" key={r.id} onClick={()=>onEdit(r)}>{r.city} · {r.date} · 编辑</button>)}</details>}
          {onConfirmTheme&&canConfirm&&(multiple||editingTheme)&&<div className="v3-tour-corrections">
            {editingTheme&&correction?<form onSubmit={async e=>{e.preventDefault();if(saving)return;setSaving(true);setError("");try{await onConfirmTheme(correction.rows,correction.artist,correction.name);setCorrection(null)}catch(e){setError(e instanceof Error?e.message:"主题更新未完成")}finally{setSaving(false)}}}>
              <label>{multiple?`确认当前筛选内 ${correction.rows.length} 场`:"更改本场的主题"}<input aria-label={multiple?"批量确认主题":"更改本场主题"} value={correction.name} maxLength={48} required disabled={saving} onChange={e=>setCorrection({...correction,name:e.target.value})}/></label>
              <p>仅修改选中场次的主题标签。</p>
              <div className="v3-tour-actions"><button className="v3-tour-button" type="submit" disabled={saving}>{saving?"确认中":multiple?"保存这些场次":"保存本场主题"}</button><button className="v3-tour-button" type="button" disabled={saving} onClick={()=>setCorrection(null)}>取消</button></div>
            </form>:<button className="v3-tour-button" type="button" disabled={saving} onClick={chooseCorrection}>批量确认 / 更名</button>}
          </div>}
        </div>}
      </article>})}</div>
    </section>)}</div>
  </section>;
}
export function V3ArchiveCollections({mode,records,onOpen,onOpenMenu,onEdit,onShare,onShareGroup,themeEvidence,onConfirmTheme,walletLayout,onWalletLayout,toolbarHost}:Props){
  const [presentation,setPresentation]=useState(false);
  useEffect(()=>{
    if(!presentation)return;
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==="Escape")setPresentation(false);
    };
    document.addEventListener("keydown",onKey);
    return()=>document.removeEventListener("keydown",onKey);
  },[presentation]);
  const props={records,onOpen,onOpenMenu,onEdit,onShare};
  const content=mode==="画报"?<Showcase {...props}/>:
    mode==="票夹"?<Wallet {...props} presentation={presentation} toolbarHost={toolbarHost} onCapture={()=>setPresentation(true)} walletLayout={walletLayout} onWalletLayout={onWalletLayout}/>:
    mode==="票根"?<Stubs {...props}/>:
    mode==="日历"?<Calendar records={records} onOpen={onOpen}/>:
    mode==="城市/场馆"?<Places records={records} onOpen={onOpen}/>:
    mode==="票价"?<Costs records={records} onOpen={onOpen}/>:
    mode==="行程"?<Itinerary records={records} onOpen={onOpen}/>:
    mode==="巡演主题"?<TourThemes records={records} themeEvidence={themeEvidence} onOpen={onOpen} onEdit={onEdit} onShareGroup={onShareGroup} onConfirmTheme={onConfirmTheme}/>:
    <Summary records={records} onOpen={onOpen}/>;
  return <div className="v3-collection-presentation" data-capture={presentation||undefined}>
    {mode!=="票夹"&&!presentation&&toolbarHost&&createPortal(<DisplayMenu onCapture={()=>setPresentation(true)}/>,toolbarHost)}
    {presentation&&<button type="button" autoFocus className="v3-capture-exit" aria-label="退出纯净展示" onClick={()=>setPresentation(false)}>退出截图</button>}
    {content}
  </div>;
}
