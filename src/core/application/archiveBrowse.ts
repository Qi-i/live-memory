import {categoryLabels,type EventRecord} from "../../domain";

export type ArchiveSortField="date"|"city"|"artist"|"category"|"edited"|"price";
export type ArchiveSortDirection="asc"|"desc";
const names=new Intl.Collator("zh-Hans-CN-u-co-pinyin",{numeric:true,sensitivity:"base"});
export const archiveArtistKey=(name:string)=>name.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();

function credits(record:EventRecord){
  return [...(record.artists||[]),...(record.lineup||[]).map(artist=>artist.name)];
}

export function archiveArtistOptions(records:readonly EventRecord[]):Array<{key:string;name:string}>{
  const options=new Map<string,string>();
  for(const record of records)for(const raw of credits(record)){
    const name=raw.trim(),key=archiveArtistKey(name),current=options.get(key);
    if(key&&(!current||name.localeCompare(current,"zh-Hans-CN")<0))options.set(key,name);
  }
  return [...options].map(([key,name])=>({key,name})).sort((a,b)=>names.compare(a.name,b.name)||a.key.localeCompare(b.key));
}

export function hasArchiveArtist(record:EventRecord,key:string){
  return credits(record).some(name=>archiveArtistKey(name)===key);
}

function eventDate(value:string){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return undefined;
  const stamp=Date.parse(value);
  return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===value?value:undefined;
}

export function compareArchiveRecords(a:EventRecord,b:EventRecord,field:ArchiveSortField,direction:ArchiveSortDirection){
  function key(row:EventRecord):string|number|undefined{
    switch(field){
      case "city":return row.city.trim()||undefined;
      case "artist":return credits(row).map(archiveArtistKey).filter(Boolean).sort(names.compare)[0];
      case "category":return categoryLabels[row.category]||undefined;
      case "edited":return Number.isFinite(Date.parse(row.updatedAt))?Date.parse(row.updatedAt):undefined;
      case "price":return typeof row.price==="number"&&Number.isFinite(row.price)?row.price:undefined;
      case "date":return eventDate(row.date);
    }
  }
  const av=key(a),bv=key(b);
  if(av===undefined&&bv!==undefined)return 1;
  if(bv===undefined&&av!==undefined)return -1;
  const compared=typeof av==="number"&&typeof bv==="number"?av-bv:
    typeof av==="string"&&typeof bv==="string"?names.compare(av,bv):0;
  if(compared)return direction==="asc"?compared:-compared;
  return (eventDate(b.date)||"").localeCompare(eventDate(a.date)||"")||
    names.compare(a.title,b.title)||a.id.localeCompare(b.id);
}
