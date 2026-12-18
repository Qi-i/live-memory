import type {EventRecord} from "../../domain";

export type ConcertTheme={name:string;source:"manual"|"alias"|"title"|"learned"|"unknown"};
export type ThemeGroup={key:string;name:string;records:EventRecord[];sources:Set<ConcertTheme["source"]>};
export type ArtistCollection={artist:string;records:EventRecord[];themes:ThemeGroup[];shared?:boolean};
// These seed aliases come from the requested examples. They are artist-scoped,
// not a universal list of tour names. More names can be learned from explicit
// titles or corrected through the existing synchronized tags.
const aliases:Record<string,readonly (readonly [string,RegExp])[]>={
  "周深":[["9.29Hz",/9[.．]29\s*(?:hz|赫[兹茲]|贺[兹茲]|赫芝)/iu],["深深的",/深深的/]],
  "薛之谦":[["天外来物",/天外来物/],["万兽之王",/万兽之王/]],
  "刀郎":[["山歌响起的地方",/山歌响起的地方/u]],
};
// Keep normalization identical to the Dart implementation, including
// full-width Latin letters, digits and punctuation.
const clean=(s:string)=>s.replace(/[\u3000\uff01-\uff5e]/g,c=>c==="\u3000"?" ":String.fromCharCode(c.charCodeAt(0)-0xfee0)).trim().replace(/\s+/g," ");
export const themeKey=(s:string)=>clean(s).toLowerCase().replace(/[\s·•・]/g,"");
const themeTag=/^主题\s*[:：]\s*(.+)$/u;
const generic=/^(?:演唱会|巡演|巡回|巡回演唱会|巡回音乐会|音乐会|个人演唱会|专场|现场|世界巡演|中国巡演|主题待确认|未识别|未知|unknown)$/iu;
function usable(value:string,record:EventRecord,artist:string){
  const s=clean(value);
  return s.length>=2&&s.length<=48&&!generic.test(s)&&
    ![artist,record.city,record.venue].some(x=>x&&themeKey(x)===themeKey(s))&&
    !/^\d{4}(?:年)?$/u.test(s)&&!/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/u.test(s);
}
export function identifyConcertTheme(record:EventRecord,artist:string):ConcertTheme{
  // A single theme tag refers to a concert, not to each festival guest.
  if(record.category!=="concert"||!record.artists.some(a=>a.trim()===artist))return {name:"主题待确认",source:"unknown"};
  const title=clean(record.title);
  const manual=[...new Map(record.tags.map(t=>clean(t).match(themeTag)?.[1]).filter((t):t is string=>!!t).map(t=>[themeKey(t),clean(t)])).values()];
  const ownsTheme=record.artists.length===1||title.includes(artist);
  if(!ownsTheme)return {name:"主题待确认",source:"unknown"};
  if(manual.length===1&&usable(manual[0],record,artist)){
    const alias=(aliases[artist]||[]).find(([name,pattern])=>themeKey(name)===themeKey(manual[0])||pattern.test(manual[0]));
    return {name:alias?.[0]||manual[0],source:"manual"};
  }
  if(manual.length)return {name:"主题待确认",source:"unknown"};
  const matches=(aliases[artist]||[]).filter(([,pattern])=>pattern.test(title));
  if(matches.length===1)return {name:matches[0][0],source:"alias"};
  if(matches.length>1)return {name:"主题待确认",source:"unknown"};
  // Only quoted names in actual concert titles are inferred. Never mine a
  // song list, note, city or payment data for tour names.
  const candidates=[...title.matchAll(/[《「『“"]([^》」』”"]{2,48})[》」』”"]/gu)]
    .map(m=>clean(m[1])).filter(s=>usable(s,record,artist));
  const unique=[...new Map(candidates.map(s=>[themeKey(s),s])).values()];
  if(unique.length===1)return {name:unique[0],source:"title"};
  if(unique.length===0&&title.includes(artist)){
    const rest=title.slice(title.indexOf(artist)+artist.length).trim();
    const matched=rest.match(/^\s*[-·:：]?\s*(?:20\d{2}\s*(?:年)?\s*)?(.{2,48}?)\s*(?:世界巡回演唱会|巡回演唱会|巡回音乐会|巡演|演唱会)/u);
    const candidate=matched?.[1]?.trim();
    // No city/venue/date or generic "个人/世界" modifier can become a tour.
    if(candidate&&usable(candidate,record,artist)&&!/(?:个人|全国|世界|年度|周年|站|体育场|体育馆|音乐节|\d{4}|\d{1,2}月)/u.test(candidate)&&
       ![record.city,record.venue].some(s=>s&&candidate.includes(s)))return {name:candidate,source:"title"};
  }
  return {name:"主题待确认",source:"unknown"};
}
export function confirmedThemeDraft(record:EventRecord,artist:string,value:string):EventRecord{
  const name=clean(value);
  if(record.category!=="concert"||record.deletedAt||record.artists.length!==1||record.artists[0].trim()!==artist||!usable(name,record,artist))
    throw Error("请为同一位歌手的有效演唱会填写明确主题（2–48字）");
  return {...record,tags:[...record.tags.filter(t=>!/^主题\s*[:：]/u.test(clean(t))),"主题："+name],updatedAt:new Date().toISOString()};
}
const sharedMarker=/拼盘|群星|联合演唱会|潮流天后/u;
const isShared=(r:EventRecord)=>new Set(r.artists.map(a=>themeKey(a)).filter(Boolean)).size>1||[r.title,...r.tags].some(s=>sharedMarker.test(s));
function sharedConcertTheme(r:EventRecord):ConcertTheme{
  const usableName=(name:string)=>usable(name,r,"")&&!/^(?:联合|拼盘|群星)$/u.test(name)&&!r.artists.some(a=>themeKey(a)===themeKey(name));
  const title=clean(r.title), manual=[...new Map(r.tags.map(t=>clean(t).match(themeTag)?.[1]).filter((t):t is string=>!!t).map(t=>[themeKey(t),clean(t)])).values()];
  if(manual.length)return manual.length===1&&usableName(manual[0])?{name:manual[0],source:"manual"}:{name:"主题待确认",source:"unknown"};
  const quotes=[...new Map([...title.matchAll(/[《「『“"]([^》」』”"]{2,48})[》」』”"]/gu)].map(m=>clean(m[1])).filter(usableName).map(n=>[themeKey(n),n])).values()];
  if(quotes.length===1)return {name:quotes[0],source:"title"};
  if(quotes.length===0&&title.includes("潮流天后"))return {name:"潮流天后",source:"title"};
  if(quotes.length===0&&usableName(title)&&![r.city,r.venue,...r.artists].some(a=>a&&title.includes(a))){
    const simple=title.match(/^(.{2,36}?)\s*(?:群星演唱会|联合演唱会|拼盘演唱会|演唱会)$/u)?.[1];
    if(simple&&usableName(simple)&&!sharedMarker.test(simple))return {name:simple,source:"title"};
  }
  return {name:"主题待确认",source:"unknown"};
}
export function groupConcertThemes(records:readonly EventRecord[],evidence:readonly EventRecord[]=records):ArtistCollection[]{
  const known=new Map<string,Map<string,string>>();
  for(const r of evidence){
    if(r.deletedAt||r.category!=="concert"||isShared(r))continue;
    for(const artist of new Set(r.artists.map(s=>s.trim()).filter(Boolean))){
      const theme=identifyConcertTheme(r,artist);
      if(theme.source==="unknown")continue;
      const names=known.get(artist)||new Map<string,string>();
      const key=themeKey(theme.name);
      if(theme.source==="manual"||!names.has(key))names.set(key,theme.name);
      known.set(artist,names);
    }
  }
  const groups=new Map<string,ArtistCollection>();
  for(const r of records){
    if(r.deletedAt||r.category!=="concert")continue;
    if(isShared(r)){
      const group=groups.get("shared:")||{artist:"联合与拼盘演唱会",records:[],themes:[],shared:true};
      if(group.records.some(row=>row.id===r.id))continue;
      group.records.push(r);
      const theme=sharedConcertTheme(r);
      const key=theme.source==="unknown"?"unknown:"+r.id:themeKey(theme.name);
      let existing=group.themes.find(t=>t.key===key);
      if(!existing){existing={key,name:theme.name,records:[],sources:new Set()};group.themes.push(existing)}
      existing.records.push(r);existing.sources.add(theme.source);groups.set("shared:",group);
      continue;
    }
    for(const artist of new Set(r.artists.map(s=>s.trim()).filter(Boolean))){
      const group=groups.get(artist)||{artist,records:[],themes:[]};
      if(group.records.some(row=>row.id===r.id))continue;
      group.records.push(r);
      let theme=identifyConcertTheme(r,artist);
      // Only infer from another unambiguous title/manual tag, never from a
      // previously learned result. Manual conflicts are never overridden.
      if(theme.source==="unknown"&&r.artists.length===1&&!r.tags.some(t=>themeTag.test(clean(t)))&&
        !/[《「『“"]/.test(r.title)&&(aliases[artist]||[]).filter(([,p])=>p.test(clean(r.title))).length<2){
        const title=themeKey(r.title);
        const hits=[...(known.get(artist)||[])].filter(([key,name])=>
          key.length>=3&&usable(name,r,artist)&&title.includes(key));
        if(hits.length===1)theme={name:hits[0][1],source:"learned"};
      }
      const key=theme.source==="unknown"?"unknown":themeKey(theme.name);
      let existing=group.themes.find(g=>g.key===key);
      if(!existing){existing={key,name:theme.name,records:[],sources:new Set()};group.themes.push(existing)}
      existing.records.push(r);existing.sources.add(theme.source);
      groups.set(artist,group);
    }
  }
  return [...groups.values()].sort((a,b)=>b.records.length-a.records.length||a.artist.localeCompare(b.artist,"zh"))
    .map(g=>({...g,themes:g.themes.sort((a,b)=>(a.key==="unknown"?1:0)-(b.key==="unknown"?1:0)||b.records.length-a.records.length||a.name.localeCompare(b.name,"zh"))}));
}
