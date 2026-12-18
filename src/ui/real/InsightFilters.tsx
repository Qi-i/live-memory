import { Map as MapIcon, RotateCcw, SlidersHorizontal } from "lucide-react";
import { useId, useRef, useState } from "react";
import { categoryLabels, statusLabels, type AppSettings, type EventRecord } from "../../domain";
import { VenueView } from "../../archive";
import { countArchiveFacets, emptyArchiveFacets, type ArchiveFacets } from "../../core/application/archiveFacets";
import type { RealArchiveReadModel } from "../../core/application/describeRealArchive";
import "./insightFilters.css";

export interface InsightFiltersProps {
  selection: ArchiveFacets;
  onChange: (next: ArchiveFacets) => void;
  facets: {
    years: string[]; artists: Array<{key:string;name:string}>;
    cities: string[]; categories: EventRecord["category"][];
  };
}

function selectionSummary(f: ArchiveFacets, facets: InsightFiltersProps["facets"]) {
  return [f.year && f.year + "年", f.status !== "all" && statusLabels[f.status],
    f.city, f.category && categoryLabels[f.category as EventRecord["category"]],
    f.artist && (facets.artists.find(a => a.key === f.artist)?.name || f.artist)].filter(Boolean).join(" · ");
}

export function InsightHeader({title, summary, selection, facets, onChange, onMap}: InsightFiltersProps & {
  title: string; summary: string; onMap?: () => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const chosen = selectionSummary(selection, facets);
  const update = (key: keyof ArchiveFacets, value: string) => onChange({...selection, [key]:value});
  return <header className="v3-insight-header" data-insight-header>
    <div className="v3-insight-title"><h1>{title}</h1><small aria-live="polite">{summary}</small></div>
    <div className="v3-insight-actions">
      <button ref={trigger} type="button" data-chosen={Boolean(chosen)} aria-expanded={expanded}
        aria-controls={id} onClick={() => setExpanded(!expanded)}><SlidersHorizontal size={15}/>筛选{chosen && <b>{countArchiveFacets(selection)}</b>}</button>
      {onMap && <button type="button" onClick={onMap} aria-label="高德地图设置"><MapIcon size={15}/>地图设置</button>}
    </div>
    {expanded && <div className="v3-insight-facets" id={id} role="group" aria-label={title+"筛选条件"} onKeyDown={e=>{
      if(e.key === "Escape"){e.stopPropagation();setExpanded(false);trigger.current?.focus();}
    }}>
      <label>年份<select aria-label={title+"年份"} value={selection.year} onChange={e=>update("year",e.target.value)}>
        <option value="">全部年份</option>{facets.years.map(year=><option key={year}>{year}</option>)}</select></label>
      <label>状态<select aria-label={title+"状态"} value={selection.status} onChange={e=>update("status",e.target.value)}>
        <option value="all">全部状态</option>{Object.entries(statusLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>城市<select aria-label={title+"城市"} value={selection.city} onChange={e=>update("city",e.target.value)}>
        <option value="">全部城市</option>{facets.cities.map(city=><option key={city}>{city}</option>)}</select></label>
      <label>艺人<select aria-label={title+"艺人"} value={selection.artist} onChange={e=>update("artist",e.target.value)}>
        <option value="">全部艺人</option>{facets.artists.map(a=><option key={a.key} value={a.key}>{a.name}</option>)}</select></label>
      <label>类型<select aria-label={title+"类型"} value={selection.category} onChange={e=>update("category",e.target.value)}>
        <option value="">全部类型</option>{facets.categories.map(c=><option key={c} value={c}>{categoryLabels[c]}</option>)}</select></label>
    </div>}
    {chosen && <div className="v3-insight-chosen"><strong>{chosen}</strong><button type="button" onClick={()=>onChange(emptyArchiveFacets)}><RotateCcw size={13}/>清除筛选</button></div>}
  </header>;
}

export function InsightEmpty({filtered}:{filtered:boolean}) {
  return <div className="v3-insight-empty" role="status"><strong>{filtered?"没有符合这些条件的演出":"暂无演出记录"}</strong>
    <p>{filtered?"调整上方条件，或清除筛选以查看全部演出。":"添加演出后，这里会显示相应的统计和地点。"}</p></div>;
}

export function FilteredCityWorkspace({data, selection, facets, onChange, mapRevision, mapSettings, onMap, onOpen}: InsightFiltersProps & {
  data:RealArchiveReadModel; mapRevision:number; mapSettings:AppSettings["map"]; onMap:()=>void; onOpen:(record:EventRecord)=>void;
}) {
  return <section className="v3-city-workspace" aria-label="城市与场馆">
    <InsightHeader title="城市与场馆" summary={data.cities.length+" 座城市 · "+data.records.length+" 场演出"}
      selection={selection} facets={facets} onChange={onChange} onMap={onMap}/>
    {data.records.length ? <VenueView key={mapRevision} records={data.records} mapSettings={mapSettings} workspaceLayout
      onOpenMapSettings={onMap} onOpen={onOpen}/> : <InsightEmpty filtered={countArchiveFacets(selection)>0}/>}
  </section>;
}
