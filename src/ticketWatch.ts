export const watchView = "ticket-watch";
export const statusText = {
  unannounced: "未官宣",
  announced: "已官宣待开票",
  scheduled: "已公布开票",
} as const;
export const platforms = ["大麦", "纷玩岛", "票星球", "猫眼", "携程", "自定义"] as const;
export const suggestedOffsets = [1440, 20, 15] as const;
export const maxOffset = 10080;
export type WatchStatus = keyof typeof statusText;
export type WatchPlatform = typeof platforms[number];
export type WatchDraft = {
  name: string;
  sessions?: { date: string; time: string }[];
  tiers?: number[];
  venue?: string;
  archivedId?: string;
  closed?: true;
  artist: string;
  city: string;
  status: WatchStatus;
  platform: WatchPlatform | "";
  customPlatform: string;
  sourceKind: "official" | "unverified";
  sourceUrl: string;
  /** Public CDN poster from the last listing read; browser-only in account v1. */
  posterUrl?: string;
  assistance: string;
  saleTime: string;
  offsets: number[];
};
export type WatchItem = WatchDraft & { id: string; revision: string };

export function emptyWatch(): WatchDraft {
  return {
    name: "", artist: "", city: "", status: "unannounced", platform: "",
    customPlatform: "", sourceKind: "unverified", sourceUrl: "", assistance: "",
    saleTime: "", offsets: [...suggestedOffsets],
  };
}

export function watchLink(href: string, open: boolean) {
  const url = new URL(href);
  if (open) url.searchParams.set("view", watchView);
  else url.searchParams.delete("view");
  return url.href;
}

// A datetime-local input represents wall-clock time, not the device's zone.
// Beijing ticket times in the supported modern period are consistently UTC+8.
export function beijingSaleTime(value: string) {
  if (!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const literal = new Date(value + ":00Z");
  if (!Number.isFinite(literal.getTime()) || literal.toISOString().slice(0, 16) !== value) return null;
  return new Date(literal.getTime() - 8 * 3600000);
}

export function normalizeOffsets(values: number[]) {
  if (values.length > 64 || values.some(n => !Number.isInteger(n) || n < 1 || n > maxOffset)) {
    throw new Error("自定义提醒需为 1–10080 分钟内的整数。");
  }
  return [...new Set(values)].sort((a, b) => b - a);
}

export function safeSource(value: string) {
  const input = value.trim();
  if (!input || input.length > 2048) return "";
  try {
    const url = new URL(input);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

export function safeWatchPoster(value?: string) {
  if (typeof value !== "string") return "";
  const src = safeSource(value);
  if (!src) return "";
  const url = new URL(src);
  return !url.port && !url.hash && ["img.alicdn.com", "img1.tking.cn"].includes(url.hostname)
    && /\.(?:jpe?g|png|webp)$/i.test(url.pathname) ? url.href : "";
}

export function validateWatch(draft: WatchDraft): WatchDraft {
  const name = draft.name.trim().slice(0, 100);
  if (!name) throw new Error("请填写演出名称。");
  if (!Object.prototype.hasOwnProperty.call(statusText, draft.status)) throw new Error("请选择有效的演出状态。");
  if (draft.platform && !platforms.includes(draft.platform)) throw new Error("请选择有效的售票平台。");
  const customPlatform = draft.platform === "自定义" ? draft.customPlatform.trim().slice(0, 40) : "";
  if (draft.platform === "自定义" && !customPlatform) throw new Error("请填写自定义平台名称。");
  const sourceUrl = safeSource(draft.sourceUrl);
  if (draft.sourceUrl.trim() && !sourceUrl) throw new Error("来源网址必须是有效的 HTTPS 链接。");
  if (draft.sourceKind === "official" && !sourceUrl) throw new Error("标为官方来源时请附上官方链接。");
  if (draft.status === "scheduled" && !beijingSaleTime(draft.saleTime)) throw new Error("请填写有效的北京时间开票时刻。");
  const sessions = Array.isArray(draft.sessions) ? draft.sessions.slice(0,120)
    .filter(s => s && typeof s.date === "string" && typeof s.time === "string" && beijingSaleTime(s.date+"T"+(s.time || "00:00")))
    .map(({date,time})=>({ date, time })) : [];
  const tiers = Array.isArray(draft.tiers) ? draft.tiers.filter(n=>Number.isFinite(n) && n > 0 && n < 100000).slice(0,80) : [];
  const posterUrl = sourceUrl ? safeWatchPoster(draft.posterUrl) : "";
  return {
    ...(posterUrl ? {posterUrl} : {}),
    ...(sessions.length ? {sessions} : {}),
    ...(tiers.length ? {tiers} : {}),
    ...(typeof draft.venue === "string" && draft.venue ? {venue:draft.venue.slice(0,160)} : {}),
    ...(typeof draft.archivedId === "string" && /^(?:record-)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$|^[0-9a-f]{32}$/i.test(draft.archivedId) ? {archivedId:draft.archivedId} : {}),
    ...(draft.closed === true && !draft.archivedId ? {closed:true} : {}),
    name, artist: draft.artist.trim().slice(0, 80), city: draft.city.trim().slice(0, 40),
    status: draft.status, platform: draft.platform, customPlatform,
    sourceKind: draft.sourceKind === "official" ? "official" : "unverified", sourceUrl,
    assistance: draft.assistance.trim().slice(0, 1000),
    saleTime: draft.status === "scheduled" ? draft.saleTime : "",
    offsets: normalizeOffsets(draft.offsets),
  };
}

const itemId = /^[0-9a-f-]{36}$/i;
export function watchPrefix(scope: string) {
  if (!scope) throw new Error("请先登录或打开本机档案。");
  return "live-memory-ticket-watch-v1:" + encodeURIComponent(scope) + ":";
}

export function readWatch(storage: Storage, scope: string) {
  const prefix = watchPrefix(scope);
  const result: WatchItem[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    try {
      const value = JSON.parse(storage.getItem(key) || "");
      if (!itemId.test(value.id) || !itemId.test(value.revision) || key !== prefix + value.id) continue;
      result.push({ ...validateWatch(value), id: value.id, revision: value.revision });
    } catch {
      // A damaged item cannot prevent access to the remaining list.
    }
  }
  return result.sort((a, b) => (a.saleTime || "9999").localeCompare(b.saleTime || "9999") || a.name.localeCompare(b.name, "zh"));
}

export function writeWatch(
  storage: Storage, scope: string, id: string, expectedRevision: string | null, value: WatchItem | null,
) {
  if (!itemId.test(id) || (value && (value.id !== id || !itemId.test(value.revision)))) throw new Error("记录标识无效。");
  const key = watchPrefix(scope) + id;
  const raw = storage.getItem(key);
  const current = raw === null ? null : JSON.parse(raw).revision;
  if (current !== expectedRevision) throw new Error("另一标签页已更改这条记录，请重新打开后再修改。");
  if (value) storage.setItem(key, JSON.stringify({ ...validateWatch(value), id, revision: value.revision }));
  else storage.removeItem(key);
}

const icsTime = (value: Date) => value.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const icsText = (value: string) => value.replace(/\\/g, "\\\\").replace(/[\r\n]+/g, "\\n").replace(/[;,]/g, "\\$&");

function foldIcs(line: string) {
  const encoder = new TextEncoder();
  let result = "", bytes = 0;
  for (const char of line) {
    const length = encoder.encode(char).length;
    if (bytes + length > 75) { result += "\r\n "; bytes = 1; }
    result += char;
    bytes += length;
  }
  return result;
}

export function calendarFor(item: WatchItem, now = new Date()) {
  const start = item.status === "scheduled" ? beijingSaleTime(item.saleTime) : null;
  if (!start || start <= now) throw new Error("只有尚未开始的开票时间可以导出提醒。");
  const summary = icsText("开票：" + item.name);
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Live Memory//Ticket Watch//ZH",
    "CALSCALE:GREGORIAN", "BEGIN:VEVENT", "UID:" + item.id + "@live-memory.local",
    "DTSTAMP:" + icsTime(now), "DTSTART:" + icsTime(start), "SUMMARY:" + summary,
  ];
  const publicDetails = [item.artist, item.city, item.customPlatform || item.platform].filter(Boolean).join(" · ");
  if (publicDetails) lines.push("DESCRIPTION:" + icsText(publicDetails));
  for (const offset of normalizeOffsets(item.offsets)) {
    if (start.getTime() - offset * 60000 <= now.getTime()) continue;
    lines.push("BEGIN:VALARM", "TRIGGER:-PT" + offset + "M", "ACTION:DISPLAY", "DESCRIPTION:" + summary, "END:VALARM");
  }
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.map(foldIcs).join("\r\n") + "\r\n";
}

export function checkPrompt(item: WatchItem) {
  const topic = JSON.stringify({ 演出: item.name, 艺人: item.artist, 城市: item.city, 平台: item.customPlatform || item.platform });
  return "请帮我每天检查一次以下演出的公开信息：" + topic +
    "。优先看艺人、主办方及官方售票平台公告，区分演出官宣、开票时间公布和改期。仅有可核验的新消息时通知我，附官方链接、适用场次和北京时间；传闻不作为确认。确认开票或演出取消后停止该跟踪。请不要登录或购票。";
}
