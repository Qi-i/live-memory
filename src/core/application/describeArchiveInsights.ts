import { categoryLabels, effectiveStatus, statusLabels, type EventRecord } from "../../domain";
import { archiveArtistOptions } from "./archiveBrowse";
import { isWatchedRealRecord } from "./describeRealArchive";

type CountRow = { label: string; total: number };

function rankedCounts(counts: Map<string, number>): CountRow[] {
  return Array.from(counts, ([label, total]) => ({label,total}))
    .sort((a,b) => b.total - a.total || a.label.localeCompare(b.label,"zh-CN"));
}

function increment(counts: Map<string, number>, label: string) {
  counts.set(label, (counts.get(label) || 0) + 1);
}

function hasCalendarDate(date:string):boolean {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
  const t=Date.parse(date);
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===date;
}

export function describeArchiveInsights(records: readonly EventRecord[], now = new Date()) {
  const categories=new Map<string,number>(), statuses=new Map<string,number>(), artists=new Map<string,number>();
  const years=new Map<string,{year:string;total:number;watched:number}>();
  const months=Array.from({length:12},(_,i) => ({label:(i+1)+"月",total:0}));
  const prices:number[]=[];
  let watchedCount=0, watchedWithDate=0;
  for (const row of records) {
    if (row.deletedAt) continue;
    const watched=isWatchedRealRecord(row,now);
    increment(categories,categoryLabels[row.category] || "其他");
    increment(statuses,row.recordState==="cancelled"?"已取消":row.recordState==="refunded"?"已退款":statusLabels[effectiveStatus(row,now)]);
    const dated=hasCalendarDate(row.date);
    if (dated) {
      const year=row.date.slice(0,4), item=years.get(year) || {year,total:0,watched:0};
      item.total++;if(watched)item.watched++;
      years.set(year,item);
    }
    if (!watched) continue;
    watchedCount++;
    if (dated) {
      watchedWithDate++;
      months[Number(row.date.slice(5,7))-1].total++;
    }
    if(typeof row.price==="number"&&Number.isFinite(row.price)&&row.price>=0) prices.push(row.price);
    for(const credit of archiveArtistOptions([row])) increment(artists,credit.key);
  }
  prices.sort((a,b)=>a-b);
  const n=prices.length, middle=Math.floor(n/2);
  const annual=[...years.values()].sort((a,b)=>b.year.localeCompare(a.year));
  return {
    watchedCount, watchedWithDate, months, annual,
    pricedCount:n,
    recordedTotal:n ? prices.reduce((sum,value)=>sum+value,0) : undefined,
    median:n ? (n%2===1 ? prices[middle] : (prices[middle-1] + prices[middle])/2) : undefined,
    categories:rankedCounts(categories), statuses:rankedCounts(statuses), artists:rankedCounts(artists).slice(0,10),
  };
}
