import type { EventRecord } from "../../domain";

export const archiveFieldLabels = {
  title:"演出名称", artists:"艺人", theme:"巡演主题", date:"日期", time:"开始时间",
  city:"城市", venue:"场馆", price:"票价", seat:"座位号", countdown:"待看倒计时", status:"状态标签",
} as const;
export type ArchiveField = keyof typeof archiveFieldLabels;
export type ArchiveFields = Record<ArchiveField, boolean>;
export type ArchiveCardMode = "poster" | "list";
export type ArchiveCardFields = Record<ArchiveCardMode, ArchiveFields>;

const defaults: ArchiveFields = {
  title:true, artists:false, theme:false,date:true,time:true,city:true,
  venue:true,price:true,seat:true,countdown:true,status:true,
};
export function normalizeArchiveFields(value: unknown, legacy: {details:boolean;listDetails:boolean}): ArchiveCardFields {
  const modes = value&&typeof value==="object" ? value as Partial<Record<ArchiveCardMode, unknown>> : {};
  function read(mode:ArchiveCardMode, fallback:ArchiveFields): ArchiveFields {
    const selected=modes[mode];
    const result={...fallback};
    if(selected&&typeof selected==="object")for(const key of Object.keys(archiveFieldLabels) as ArchiveField[]){
      const item=(selected as Partial<ArchiveFields>)[key];
      if(typeof item==="boolean")result[key]=item;
    }
    return result;
  }
  return {
    poster:read("poster",{...defaults,venue:legacy.details,price:legacy.details,seat:legacy.details}),
    list:read("list",{...defaults,artists:true,price:legacy.listDetails,seat:legacy.listDetails}),
  };
}

const calendarDate = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"});
export function concertCountdown(record:Pick<EventRecord,"date"|"status"|"recordState">, now=new Date()): string {
  if(record.status!=="planned"||record.recordState!=="normal"||!/^\d{4}-\d{2}-\d{2}$/.test(record.date))return "";
  const target=Date.parse(record.date+"T00:00:00Z");
  if(!Number.isFinite(target)||new Date(target).toISOString().slice(0,10)!==record.date)return "";
  const part=Object.fromEntries(calendarDate.formatToParts(now).map(item=>[item.type,item.value]));
  const today=Date.parse(`${part.year}-${part.month}-${part.day}T00:00:00Z`);
  const days=(target-today)/86400000;
  return days<0?"":days===0?"今天开演":`还有 ${days} 天`;
}
