import { useMemo } from "react";
import { countArchiveFacets } from "../../core/application/archiveFacets";
import { describeArchiveInsights } from "../../core/application/describeArchiveInsights";
import type { RealArchiveReadModel } from "../../core/application/describeRealArchive";
import { InsightEmpty, InsightHeader, type InsightFiltersProps } from "./InsightFilters";
import "./archiveStatistics.css";

const money = (value?:number) => value===undefined?"—":"¥"+value.toLocaleString("zh-CN",{maximumFractionDigits:2});
const percent = (n:number,d:number) => d ? Math.round(100*n/d) : 0;

function Distribution({title,items,denominator,empty}:{title:string;items:{label:string;total:number}[];denominator?:number;empty?:string}) {
  const max=Math.max(1, ...items.map(r=>r.total));
  return <section className="v3-stats-card">
    <h2>{title}</h2>
    {items.map(({label,total})=><div className="v3-real-bar-row" key={label}>
      <span title={label}>{label}</span><div aria-hidden="true"><i style={{width:(100*total/(denominator||max))+"%"}}/></div>
      <b>{total}{denominator!==undefined&&<small>{percent(total,denominator)}%</small>}</b>
    </div>)}
    {!items.length&&<p>{empty||"暂无记录"}</p>}
  </section>;
}

export function RealStatistics({data,selection,facets,onChange}:InsightFiltersProps & {data:RealArchiveReadModel}) {
  const view=useMemo(()=>describeArchiveInsights(data.records),[data.records]);
  const {annual,months,watchedCount,watchedWithDate,pricedCount,recordedTotal,median}=view;
  const n=data.records.length;
  const locationsWithCity=data.cities.reduce((sum,r)=>sum+r.total,0);
  const maxYear=Math.max(1,...annual.map(r=>r.total));
  const maxMonth=Math.max(1,...months.map(r=>r.total));
  return <section className="v3-real-panel v3-archive-stats">
    <InsightHeader title="观演统计" summary={n+" 场演出"} selection={selection} facets={facets} onChange={onChange} compact/>
    {!n ? <InsightEmpty filtered={countArchiveFacets(selection)>0}/> : <>
      <div className="v3-real-metrics">
        <article><strong>{n}</strong><span>有效档案</span></article>
        <article><strong>{watchedCount}</strong><span>已看演出</span><small>{percent(watchedCount,n)}% 的有效档案</small></article>
        <article><strong>{data.cities.length}</strong><span>涉及城市</span>{locationsWithCity<n&&<small>{n-locationsWithCity} 场未填写城市</small>}</article>
        <article><strong>{money(recordedTotal)}</strong><span>已看演出 · 记录票价合计</span><small data-price-coverage>{pricedCount}/{watchedCount} 场已看有票价{median!==undefined&&<> · 中位数 {money(median)}</>}</small></article>
      </div>
      <div className="v3-real-breakdown">
        <div className="v3-breakdown-column">
          <section className="v3-stats-card">
            <h2>{selection.year||"历年"}月度观演</h2>
            {watchedWithDate ? <div className="v3-stats-months" role="group" aria-label="各月已看场次">
              {months.map(m=><div key={m.label}><b>{m.total}</b><span aria-hidden="true"><i style={{height:(100*m.total/maxMonth)+"%"}}/></span><small>{m.label}</small></div>)}
            </div> : <p>筛选范围内暂无带日期的已看演出。</p>}
          </section>
          <section className="v3-stats-card v3-stats-annual">
            <h2>年度分布</h2>
            {annual.length>0&&<div className="v3-stats-annual-legend"><i/>已看 <i/>其他档案</div>}
            {annual.map(row=><div className="v3-real-bar-row" key={row.year} aria-label={row.year+"年：已看 "+row.watched+" 场，共 "+row.total+" 场"}>
              <span>{row.year}</span>
              <div aria-hidden="true"><i style={{width:(100*row.total/maxYear)+"%"}}><em style={{width:(100*row.watched/row.total)+"%"}}/></i></div>
              <b>{row.watched} / {row.total}</b>
            </div>)}
            {!annual.length&&<p>暂无带日期的演出。</p>}
          </section>
          <Distribution title="演出类型" denominator={n} items={view.categories}/>
        </div>
        <div className="v3-breakdown-column">
          <Distribution title="观演状态" denominator={n} items={view.statuses}/>
          <Distribution title="城市分布" items={data.cities.slice(0,15).map(r=>({label:r.city,total:r.total}))} empty="暂无城市记录"/>
          <Distribution title="常看艺人" items={view.artists.map(r=>({...r,label:facets.artists.find(a=>a.key===r.label)?.name||r.label}))} empty="暂无已看艺人记录"/>
        </div>
      </div>
    </>}
  </section>;
}
