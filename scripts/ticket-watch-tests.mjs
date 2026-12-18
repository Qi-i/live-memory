import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import ts from "typescript";

const code = ts.transpileModule(readFileSync(new URL("../src/ticketWatch.ts", import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.ESNext },
}).outputText;
const t = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
const storage = new class {
  values = new Map();
  get length() { return this.values.size; }
  key(i) { return [...this.values.keys()][i] ?? null; }
  getItem(k) { return this.values.get(k) ?? null; }
  setItem(k, v) { this.values.set(k, v); }
  removeItem(k) { this.values.delete(k); }
}();

const now = new Date("2030-06-01T10:00:00Z");
const posterUrl = "https://img.alicdn.com/imgextra/i2/111111/watching.jpg";
const id = randomUUID(), revision = randomUUID();
const entry = { ...t.emptyWatch(), id, revision, name: "重庆、北京；演唱会".repeat(8), artist: "测试艺人",
  city: "北京", status: "scheduled", platform: "大麦", sourceKind: "official",
  sourceUrl: "https://example.org/stage?private-token=hidden", assistance: "private-notes-hidden", posterUrl,
  saleTime: "2030-06-04T10:00", offsets: [1440, 20, 15, 60, 20] };

assert.equal(t.beijingSaleTime(entry.saleTime).toISOString(), "2030-06-04T02:00:00.000Z");
for (const invalid of ["2031-02-29T12:00", "2030-06-01T24:00", "2030-06-01T12:60", "2030-06-01T09:00+08:00"]) assert.equal(t.beijingSaleTime(invalid), null);
assert.equal(t.beijingSaleTime("2032-02-29T12:00").toISOString(), "2032-02-29T04:00:00.000Z");
assert.equal(t.safeSource("javascript:alert(1)"), "");
assert.equal(t.safeSource("https://user:secret@example.org/"), "");
assert.equal(t.safeWatchPoster(posterUrl),posterUrl);
for(const invalid of [
  "https://img.alicdn.com.fake.invalid/poster.jpg","https://img.alicdn.com:1234/poster.jpg",
  "https://anonymous:token@img.alicdn.com/poster.jpg","http://img.alicdn.com/poster.jpg",
  "https://img.alicdn.com/poster.svg","https://img.alicdn.com/poster.jpg#x",
]) assert.equal(t.safeWatchPoster(invalid),"");
assert.throws(() => t.validateWatch({ ...entry, sourceUrl: "", sourceKind: "official" }));
assert.throws(() => t.validateWatch({ ...entry, platform: "自定义" }));
assert.throws(() => t.validateWatch({ ...entry, offsets: [0, 123456] }));
assert.equal(t.validateWatch({ ...entry, status: "announced" }).saleTime, "");
assert.equal(t.watchLink("https://qi-i.github.io/live-memory/", true), "https://qi-i.github.io/live-memory/?view=ticket-watch");
assert.equal(t.watchLink("https://qi-i.github.io/live-memory/?v2-classic&view=ticket-watch", false), "https://qi-i.github.io/live-memory/?v2-classic=");
t.writeWatch(storage, "account:first", id, null, entry);
assert.deepEqual(t.readWatch(storage, "account:first")[0].offsets, [1440, 60, 20, 15]);
assert.equal(t.readWatch(storage, "account:first")[0].posterUrl,posterUrl);
assert.equal(t.readWatch(storage, "account:second").length, 0);
assert.equal(t.readWatch(storage, "device").length, 0);
const edited = { ...entry, name: "新名称", revision: randomUUID() };
t.writeWatch(storage, "account:first", id, revision, edited);
assert.throws(() => t.writeWatch(storage, "account:first", id, revision, null), /另一标签页/);
t.writeWatch(storage, "account:first", id, edited.revision, null);
assert.equal(t.readWatch(storage, "account:first").length, 0);
const calendar = t.calendarFor(entry, now);
assert.match(calendar, /DTSTART:20300604T020000Z\r\n/);
assert.equal((calendar.match(/BEGIN:VALARM/g) || []).length, 4);
for (const line of calendar.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75);
const unfolded = calendar.replaceAll("\r\n ", "");
assert.match(unfolded, /TRIGGER:-PT20M/);
assert.match(unfolded, /TRIGGER:-PT60M/);
assert.doesNotMatch(unfolded, /private-notes-hidden|private-token|alicdn/);
assert.doesNotMatch(t.checkPrompt(entry), /private-notes-hidden|private-token|alicdn/);
assert.doesNotMatch(t.calendarFor(entry, new Date("2030-06-04T01:39:00Z")), /TRIGGER:-PT60M/);
assert.throws(() => t.calendarFor({ ...entry, status: "announced" }, now));
assert.throws(() => t.calendarFor(entry, new Date("2030-06-04T02:00:00Z")));
console.log("ticket watch: scoped CRUD, stale edits, input, route, timezone, calendar and privacy checks passed");
