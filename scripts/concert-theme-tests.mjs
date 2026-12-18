import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const source=readFileSync(new URL("../src/core/application/concertThemes.ts",import.meta.url),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {identifyConcertTheme,groupConcertThemes}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
const record=(id,artist,title,extras={})=>({id,category:"concert",artists:[artist],title,tags:[],city:"北京",venue:"体育馆",date:"2026-01-01",...extras});
const rows=[
 record("1","周深","周深9.29赫兹巡回演唱会"),
 record("2","周深","周深 ９．２９Ｈｚ 郑州站",{city:"郑州"}),
 record("3","周深","周深深深的巡回演唱会"),
 record("4","薛之谦","薛之谦天外来物演唱会"),
 record("5","薛之谦","薛之谦万兽之王演唱会"),
 record("6","歌手甲","歌手甲《海的另一端》巡回演唱会"),
 record("7","歌手甲","歌手甲 海的另一端 巡回演唱会"),
 record("8","歌手甲","歌手甲 北京演唱会",{note:"天外来物",setlist:["深深的"]}),
 record("9","歌手甲","歌手甲《别的主题》演唱会",{tags:["主题：海的另一端"]}),
 record("10","周深","周深9.29Hz", {deletedAt:"2026-01-01"}),
 record("11","周深","周深音乐节",{category:"festival"}),
];
const groups=groupConcertThemes(rows);
const g=a=>groups.find(g=>g.artist===a);
assert.equal(g("周深").records.length,3);
assert.deepEqual(g("周深").themes.map(x=>[x.name,x.records.length]),[["9.29Hz",2],["深深的",1]]);
assert.equal(g("薛之谦").themes.length,2);
assert.equal(g("歌手甲").themes.find(t=>t.name==="海的另一端").records.length,3);
assert.equal(g("歌手甲").themes.find(t=>t.key==="unknown").records.length,1);
assert.equal(identifyConcertTheme(record("x","周深","周深 深深的 9.29Hz"),"周深").source,"unknown");
assert.equal(identifyConcertTheme(record("x","周深","周深 9.29Hz",{tags:["主题：深深的"]}),"周深").name,"深深的");
assert.equal(identifyConcertTheme(record("x","周深","周深 9.29Hz",{tags:["主题：深深的","主题：9.29Hz"]}),"周深").source,"unknown");
assert.equal(identifyConcertTheme(record("x","歌手甲","歌手乙《海》巡演",{artists:["歌手甲","歌手乙"]}),"歌手甲").source,"unknown");
console.log("Artist-scoped tours: aliases, explicit title extraction, overrides, ambiguous and deleted records passed");
const seed=record("seed","歌手甲","歌手甲《海的另一端》巡回演唱会");
const short=record("short","歌手甲","海的另一端 · 郑州站",{city:"郑州"});
const other=record("other","歌手乙","海的另一端 · 郑州站",{city:"郑州"});
assert.equal(groupConcertThemes([short],[seed,short])[0].themes[0].name,"海的另一端");
assert.ok(groupConcertThemes([short],[seed,short])[0].themes[0].sources.has("learned"));
assert.equal(groupConcertThemes([other],[seed,other])[0].themes[0].key,"unknown");
assert.equal(groupConcertThemes([short],[{...seed,deletedAt:"2026-01-01"},short])[0].themes[0].key,"unknown");
assert.equal(groupConcertThemes([{...short,tags:["主题：未知"]}],[seed])[0].themes[0].key,"unknown");
assert.equal(groupConcertThemes([record("conflict","周深","周深 9.29Hz 深深的")],[rows[0]])[0].themes[0].key,"unknown");
const bill=record("bill","甲","潮流天后演唱会 · 乌鲁木齐站",{artists:["甲","乙","丙","丁"]});
const shared=groupConcertThemes([bill,bill,record("solo","甲","甲《个人主题》巡演"),record("untitled","甲","北京场",{artists:["甲","乙"]})]);
assert.equal(shared.flatMap(g=>g.records).filter(r=>r.id==="bill").length,1);
assert.equal(shared.find(g=>g.shared).themes.find(t=>t.records[0].id==="bill").name,"潮流天后");
assert.ok(shared.find(g=>g.shared).themes.some(t=>t.key==="unknown:untitled"));
assert.equal(shared.find(g=>g.artist==="甲").records.length,1);
assert.equal(groupConcertThemes([{...bill,title:"无主题",tags:["主题：夏夜"]}])[0].themes[0].name,"夏夜");
assert.equal(identifyConcertTheme(record("tour-prefix","刀郎","山歌响起的地方·刀郎2025巡回演唱会·乌鲁木齐站"),"刀郎").name,"山歌响起的地方");
assert.equal(identifyConcertTheme(record("generic-tour","歌手甲","歌手甲2025巡回演唱会"),"歌手甲").source,"unknown");
