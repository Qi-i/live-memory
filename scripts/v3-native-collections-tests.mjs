import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {runInNewContext} from "node:vm";
import ts from "typescript";

const source=await readFile(new URL("../src/ui/real/collectionMetrics.ts",import.meta.url),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{
  module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
}}).outputText;
const env={exports:{}};
runInNewContext(js,env);
const {groupByCity,groupByArtist,summarizeRecordedPrices,formatTicketPriceTitle,groupCalendarDays}=env.exports;
const records=[
  {id:"1",city:"北京",artists:["周深","周深"],price:0,date:"2026-09-27",title:"第一场"},
  {id:"2",city:"北京",artists:["周深","毛不易"],price:380,date:"2026-09-27",title:"第二场"},
  {id:"3",city:"天津",artists:["汪苏泷"],price:undefined,date:"2026-10-16",title:"第三场"},
  {id:"4",city:"天津",artists:[],price:929,date:"2026-10-18",title:"第四场"},
  {id:"5",city:"",artists:[],price:null,date:"2026-10-31",title:"第五场"},
];
assert.equal(groupByCity(records)[0][0],"北京");
assert.equal(groupByCity(records)[0][1].length,2);
assert.equal(groupByCity(records).length,3);
const artist=groupByArtist(records);
assert.equal(artist.find(([name])=>name==="周深")[1].length,2,
  "Same artist repeated in a single lineup counts only once");
assert.equal(artist.length,3);
const cost=summarizeRecordedPrices(records);
assert.equal(cost.total,1309);
assert.equal(cost.count,3,"Zero-priced concerts still have a recorded price");
assert.equal(cost.missing,2,"Never invent missing prices");
for(const [title,city,expected] of [
  ["[郑州] 周深2026「深深的」巡回演唱会-郑州站","郑州","周深2026「深深的」巡回演唱会 · 郑州"],
  ["赵雷「没有信号」2024巡演—西安场","西安市","赵雷「没有信号」2024巡演 · 西安市"],
  ["【武汉站】巡演（武汉）","武汉","巡演 · 武汉"],
  ["【上海市】— 某巡演——上海市场","上海","某巡演 · 上海"],
  ["北京一夜","北京","北京一夜 · 北京"],
  ["【特邀嘉宾】某巡演-嘉宾场","成都","【特邀嘉宾】某巡演-嘉宾场 · 成都"],
  ["某巡演-郑州站","上海","某巡演-郑州站 · 上海"],
  ["某巡演-郑州站","","某巡演-郑州站"],
])assert.equal(formatTicketPriceTitle({title,city}),expected,title);
const september=groupCalendarDays(records,"2026-09");
assert.equal(september.get(27).length,2);
assert.equal(september.has(16),false);
assert.equal(groupCalendarDays(records,"bad-format").size,0);
assert.equal(records.length,5,"Read model cannot mutate source records");

const ui=await readFile(new URL("../src/ui/real/V3ArchiveCollections.tsx",import.meta.url),"utf8");
const workspace=await readFile(new URL("../src/ui/real/V3RealWorkspace.tsx",import.meta.url),"utf8");
const share=await readFile(new URL("../src/shareStudio.tsx",import.meta.url),"utf8");
const migration=await readFile(new URL("../src/ui/system/V3MigrationPanel.tsx",import.meta.url),"utf8");
const viewCSS=await readFile(new URL("../src/ui/real/v3Collections.css",import.meta.url),"utf8");
const shareCSS=await readFile(new URL("../src/ui/real/v3ShareStudio.css",import.meta.url),"utf8");
for(const mode of ["画报","票夹","票根","日历","城市/场馆","票价","行程","巡演主题"]){
  assert.match(ui,new RegExp('mode==="'+mode.replace("/","\\/")+'"'));
}
assert.doesNotMatch(ui,/回忆视图|mode==="回忆"/);
assert.doesNotMatch(workspace,/\["回忆",/);
assert.match(workspace,/record\.note.*isHistoricalImportInstruction.*record\.setlist/,"Personal notes and setlists remain available inside archive details");
assert.match(ui,/<Summary records=\{records\} onOpen=\{onOpen\}/,
  "The final collection mode must render the summary rather than disappearing");
for(const keyword of [".map(", "onOpen(record.id)", "onShare", "onEdit"])assert.ok(ui.includes(keyword));
assert.match(ui,/groupByCity\(records\)/);
assert.match(ui,/groupByArtist\(records\)/);
assert.match(ui,/summarizeRecordedPrices\(records\)/);
assert.match(ui,/groupCalendarDays\(records,selectedMonth\)/);
assert.doesNotMatch(workspace,/<ArchivePage|advancedLayouts|pageIndex|PAGE_SIZE/);
assert.match(workspace,/<V3ArchiveCollections\b[^>]*\bmode=/);
assert.match(workspace,/filterStatus/);
assert.match(workspace,/filterCity/);
assert.match(workspace,/filterYear/);
assert.match(workspace,/favoritesOnly/);
assert.match(workspace,/sortMode/);
assert.match(workspace,/records=\{shareGroup\?records\.filter\(r=>shareGroup\.scope===actualScope&&shareGroup\.ids\.includes\(r\.id\)\):shareRecord\?records\.filter\(r=>r\.id===shareRecord\.id\):shareCandidates\}/);
assert.match(workspace,/const shareCandidates=page==="档案"\?active:pageModel\.records/);
assert.match(workspace,/onShareGroup=\{\(rows,title\)=>/);
assert.match(share,/initialHeadline/);
assert.match(share,/\.filter\(record => !record.deletedAt\)/,
  "Trashed source records must never be exported in social story canvases");
assert.match(share,/useState<ItemLimit>\("all"\)/);
for(const name of ["selectV3TicketAlbum","selectV3LongTimeline","selectV3CityStory","selectV3EditorialPicks"]){
  assert.match(share,new RegExp(name));
}
assert.doesNotMatch(migration,/await inspect\("account"\)/);
assert.match(migration,/onClick=\{\(\)=>void stageLegacyMedia\(\)\}/);
assert.match(migration,/role="status"\s*aria-live="polite"/);
assert.match(migration,/已开始原图私有复制/);
assert.match(workspace,/savedArchiveMode/);
assert.match(workspace,/localStorage.setItem\(viewPreferenceKey,mode\)/);
assert.match(viewCSS,/\.v3-collection-cost-list>button strong\{grid-column:1;grid-row:1;/,
  "Mobile cost records keep titles and values readable");
assert.match(shareCSS,/grid-template-areas:\s*"bar" "canvas" "panel"/,
  "Mobile sharing must present the live artwork before the long control panel");
assert.match(share,/setFormat\("adaptive-portrait"\)/,
  "Poster wall presets must offer a portrait-oriented, readable default");

assert.match(ui,/aria-label="纯净截图展示"/);
assert.match(ui,/aria-label="退出纯净展示"/);
assert.match(ui,/v3-collection-calendar-agenda/,
  "Mobile calendar must offer a date/title/venue agenda instead of tiny cells");
assert.match(ui,/aria-label="选择演出年份"/);
assert.match(ui,/aria-label="选择演出月份"/);
assert.match(ui,/aria-label="输入年份或年月"/);
assert.match(ui,/v3-calendar-year-grid/,"Year view must show all month entry cards");
assert.match(await readFile(new URL("../src/ui/real/archiveCatalogPages.css",import.meta.url),"utf8"),/--archive-day-size:36px/,
  "Mobile uses a compact date grid paired with the readable agenda");
assert.match(ui,/data-capture=\{presentation\|\|undefined\}/,"Capture uses the live gallery");
assert.doesNotMatch(ui,/\bis-presentation\b/,"Do not repaint or reframe the gallery in screenshot mode");
assert.match(ui,/event\.key==="Escape"/,"Desktop capture exits with Escape");

console.log("V3 native views, persisted display choice, readable mobile collections and preview-first sharing passed.");
