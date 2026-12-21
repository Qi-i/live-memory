import type {EventRecord} from "../../domain";

export function groupByCity(records:readonly EventRecord[]){
  const groups=new Map<string,EventRecord[]>();
  for(const record of records){
    const city=record.city.trim()||"城市待补";
    groups.set(city,[...(groups.get(city)||[]),record]);
  }
  return [...groups.entries()].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0],"zh"));
}

export function groupByArtist(records:readonly EventRecord[]){
  const groups=new Map<string,EventRecord[]>();
  for(const record of records){
    for(const name of new Set(record.artists.map(x=>x.trim()).filter(Boolean))){
      groups.set(name,[...(groups.get(name)||[]),record]);
    }
  }
  return [...groups.entries()].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0],"zh"));
}

export function summarizeRecordedPrices(records:readonly EventRecord[]){
  const priced=records.filter(record=>typeof record.price==="number"&&Number.isFinite(record.price));
  return {
    total:priced.reduce((sum,row)=>sum+(row.price||0),0),
    count:priced.length,
    missing:records.length-priced.length,
  };
}

/** Strip only city labels that duplicate the record's city, without editing the archive. */
export function formatTicketPriceTitle({title,city}:Pick<EventRecord,"title"|"city">){
  const original=title.trim(), location=city.trim();
  if(!location)return original;
  const name=location.replace(/市$/u,"");
  if(!name||original===location)return original;
  const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const tag=escaped+"(?:市)?\\s*(?:站|场)?";
  const boxed="(?:\\[\\s*"+tag+"\\s*\\]|【\\s*"+tag+"\\s*】|［\\s*"+tag+"\\s*］|（\\s*"+tag+"\\s*）|\\(\\s*"+tag+"\\s*\\))";
  const separators="[-‐‑‒–—－·｜|]";
  const prefix=new RegExp("^(?:"+boxed+"\\s*(?:"+separators+"+\\s*)?)+","iu");
  const suffix=new RegExp("\\s*(?:"+boxed+"|"+separators+"+\\s*"+tag+"|\\s+"+tag+")\\s*$","iu");
  let clean=original.replace(prefix,"").trim();
  while(suffix.test(clean))clean=clean.replace(suffix,"").trimEnd();
  return clean?clean+" · "+location:original;
}

export function groupCalendarDays(records:readonly EventRecord[],month:string){
  const group=new Map<number,EventRecord[]>();
  if(!/^\d{4}-\d{2}$/.test(month))return group;
  const [year,number]=month.split("-").map(Number);
  const days=new Date(year,number,0).getDate();
  for(const record of records){
    if(!record.date.startsWith(month+"-"))continue;
    const day=Number(record.date.slice(8,10));
    if(day>=1&&day<=days)group.set(day,[...(group.get(day)||[]),record]);
  }
  return group;
}
