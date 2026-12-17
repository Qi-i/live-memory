import { EventCategory, EventStatus, ImportDraft, createId, normalizeStatus } from "./domain";
import { knownDamaiMedia, knownDamaiEventFacts } from "./posterRegistry";

export function getDamaiItemId(url: string) {
  try {
    const parsed = new URL(url);
    const id = parsed.searchParams.get("itemId") || parsed.searchParams.get("id") || "";
    return /^\d{1,24}$/.test(id) ? id : "";
  } catch {
    return "";
  }
}

export function extractUrls(text: string) {
  return Array.from(new Set((text.match(/https?:\/\/[^\s"'<>]+/g) || []).map((url) => url.replace(/[),，。]+$/, ""))));
}

export function cleanupDamaiTitle(value: string) {
  return String(value || "")
    .replace(/[【〖\[]\s*网上订票\s*[】〗\]]/g, "")
    .replace(/(?:\s*[-—–_|｜]\s*)?大麦网\s*$/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function getDamaiLinkTitle(url: string) {
  try {
    const params = new URL(url).searchParams;
    return cleanupDamaiTitle(params.get("clicktitle") || params.get("title") || "");
  } catch {
    return "";
  }
}

export type TicketingPlatform = "damai" | "fenwandao" | "piaoxingqiu";

export function detectTicketingPlatform(url: string): TicketingPlatform | "" {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return ""; }
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || parsed.port) return "";
  const host = parsed.hostname;
  if (/(^|\.)damai\.cn$/i.test(host)) return "damai";
  if (/(^|\.)(livelab\.com\.cn|fenwandao\.com)$/i.test(host)) return "fenwandao";
  if (/(^|\.)piaoxingqiu\.com$/i.test(host)) return "piaoxingqiu";
  return "";
}


// A date range does not imply daily performances. Never fill missing days.
export function ticketChoices(text: string) {
  const sessions = new Map<string, {date: string; time: string}>();
  const prices = new Set<number>();
  let saleTime = "";
  const seen = text.slice(0, 500000).replace(/https?:\/\/[^\s"'<>]+/g, "")
    .replace(/["'](showTime|showDate|performTime|performanceTime|performName|startTime|saleTime|skuPrice|priceName|skuName|priceRange)["']\s*:\s*["']?([^"'\n}\]]{1,160})/gi,
      (_,key:string,value:string) => "\n" + (/price|sku/i.test(key) ? "票档" : /sale/i.test(key) ? "开票" : "演出时间") + "：" + value + "\n");
  const pad = (v: string) => v.padStart(2,"0");
  for (const raw of seen.replace(/(开票时间|开售时间|演出时间|演出场次|票档|票价)[:：]?\s*\n/g,"$1：").split(/\r?\n|[;；]|(?=开票时间|开售时间|演出时间|演出场次|票档|票价)/)) {
    const line = raw.trim().slice(0,1500);
    if (!line) continue;
    if (/票价|票档|[¥￥]|元/.test(line) && !/手续费|违约金|退款|运费|优惠券|配送费/.test(line)) {
      const fees = line.replace(/20\d{2}[.\/年-]\d{1,2}[.\/月-]\d{1,2}日?|\d{1,2}[:：]\d{2}/g, "").replace(/^.*?(?:票价|票档)\s*[:：]?/, "");
      for (const m of fees.matchAll(/(?:^|[¥￥\s/、,，:：|档区台座场票元~至-])(\d{1,5}(?:\.\d{1,2})?)(?=$|[元\s/、,，|~至-])/g)) {
        if (+m[1] > 0 && prices.size < 80) prices.add(+m[1]);
      }
    }
    const sale = /开售|开票|预售时间|开抢|售票时间/.test(line);
    if (!sale && /发布|下单|截止|报名|退票|订单|入场|结束时间|场馆须知|公告日期|更新时间|收货|Published|Updated/i.test(line)) continue;
    const matches = Array.from(line.matchAll(/(?:^|[^\d])(20\d{2})[.\/年-]\s*(\d{1,2})[.\/月-]\s*(\d{1,2})(?!\d)日?|[、,，/]\s*(?:(\d{1,2})[.\/月-])?(\d{1,2})(?![\d:：])日?/g));
    const dates: {date:string; times:string[]}[] = [];
    let year="", month="";
    for (const [i, m] of matches.entries()) {
      if (m[1]) year = m[1];
      if (!year) continue;
      month = m[2] || m[4] || month;
      const date = year + "-" + pad(month) + "-" + pad(m[3] || m[5]);
      const d = new Date(date + "T00:00Z");
      if (!Number.isFinite(+d) || d.toISOString().slice(0,10) !== date) continue;
      const part = line.slice(m.index! + m[0].length, matches[i + 1]?.index);
      const times = Array.from(part.matchAll(/(?:^|[^\d])([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/g), t=>pad(t[1])+":"+t[2]);
      dates.push({date, times});
    }
    const allTimes = new Set(dates.flatMap(d => d.times));
    for (const {date,times} of dates) {
      if (sale) { if (!saleTime && times[0]) saleTime = date+"T"+times[0]; continue; }
      for (const time of times.length ? times : allTimes.size === 1 ? [...allTimes] : [""]) {
        if (sessions.size < 120) sessions.set(date+time,{date,time});
      }
    }
  }
  return { sessions: [...sessions.values()], tiers: [...prices].sort((a,b)=>a-b), saleTime };
}

function mergeChoices(primary: Partial<ImportDraft>, fallback: Partial<ImportDraft>) {
  const sessions = new Map([...primary.sessions || [], ...fallback.sessions || []].map(s=>[s.date+s.time,s]));
  return {
    sessions: [...sessions.values()].filter(s=>s.time || ![...sessions.values()].some(t=>s.date===t.date && t.time)),
    tiers: [...new Set([...primary.tiers || [], ...fallback.tiers || []])].sort((a,b)=>a-b),
    saleTime: primary.saleTime || fallback.saleTime,
  };
}

export async function createDraftsFromText(text: string): Promise<ImportDraft[]> {
  const urls = extractUrls(text);
  const drafts: ImportDraft[] = [];
  for (const url of urls) {
    const platform = detectTicketingPlatform(url);
    if (platform === "damai") {
      const draft = await fetchDamaiDraft(url);
      // If one link is accompanied by pasted event-page text, do not discard
      // the date/venue lines just because a URL was present.
      if (urls.length === 1 && /(?:^|\n)\s*(?:演出时间|时间|演出场馆|场馆)\s*[:：]/m.test(text)) {
        const pasted = parseDamaiReaderText(text, url);
        const date = pasted.date || draft.date;
        drafts.push({
          ...draft,
          date,
          time: pasted.time || draft.time,
          city: pasted.city || draft.city,
          venue: pasted.venue || draft.venue,
          address: pasted.address || draft.address,
          status: normalizeStatus(undefined, date),
          importConfidence: Math.max(draft.importConfidence, pasted.importConfidence ?? 0),
        });
      } else {
        drafts.push(draft);
      }
    } else if (platform) {
      drafts.push(await fetchTicketingDraft(url, platform));
    } else {
      drafts.push(basicUrlDraft(url));
    }
  }
  if (!drafts.length && text.trim()) drafts.push(parsePlainTextDraft(text));
  return drafts.map(draft => {
    const choices = mergeChoices(urls.length <= 1 ? ticketChoices(text) : {}, draft);
    const first = choices.sessions[0];
    return first ? { ...draft, ...choices, ...first, status: normalizeStatus(undefined,first.date) }
      : { ...draft, ...choices };
  });
}

export async function fetchDamaiDraft(url: string): Promise<ImportDraft> {
  const itemId = getDamaiItemId(url);
  const linkTitle = getDamaiLinkTitle(url);
  const knownFacts = knownDamaiEventFacts(itemId);
  const fallback: ImportDraft = {
    ...basicUrlDraft(url, "damai"),
    title: linkTitle || "大麦项目",
    // Verified facts can remain usable when the ticketing reader is blocked.
    // Never substitute today's date for a missing show date.
    date: knownFacts?.date || "",
    time: knownFacts?.time,
    city: knownFacts?.city || inferCity(linkTitle),
    venue: knownFacts?.venue || "",
    address: knownFacts?.address,
    status: normalizeStatus(undefined, knownFacts?.date),
    artists: inferArtists(linkTitle),
    importConfidence: knownFacts ? 0.92 : linkTitle ? 0.55 : 0.25,
  };
  if (!itemId) return fallback;
  const knownMedia = knownDamaiMedia(itemId);
  let best: ImportDraft = {
    ...fallback,
    posterUrl: knownMedia.posterUrl || undefined,
    seatMapUrl: knownMedia.seatMapUrl || undefined,
  };
  // Desktop and mobile pages do not always expose the same project metadata.
  for (const readerUrl of [
    `https://r.jina.ai/http://detail.damai.cn/item.htm?id=${itemId}`,
    `https://r.jina.ai/http://m.damai.cn/shows/item.html?itemId=${itemId}`,
  ]) {
    try {
      const response = await fetchWithTimeout(readerUrl, 10000);
      if (!response.ok) continue;
      const parsed = parseDamaiReaderText(await response.text(), url);
      best = {
        ...best,
        ...parsed,
        ...mergeChoices(parsed,best),
        id: fallback.id,
        title: parsed.title && parsed.title !== "大麦项目" ? parsed.title : best.title,
        date: parsed.date || best.date,
        time: parsed.time || best.time,
        city: parsed.city || best.city,
        venue: parsed.venue || best.venue,
        address: parsed.address || best.address,
        status: normalizeStatus(undefined, parsed.date || best.date),
        // Explicitly verified item media must never be replaced by a heuristic
        // image selected from the page's promotional content.
        posterUrl: knownMedia.posterUrl || parsed.posterUrl || best.posterUrl,
        seatMapUrl: knownMedia.seatMapUrl || parsed.seatMapUrl || best.seatMapUrl,
        sourceUrl: url,
        sourceChannel: "damai",
        importConfidence: Math.max(best.importConfidence, parsed.importConfidence ?? 0),
      };
      if (best.date && best.venue && best.posterUrl) break;
    } catch {
      // Preserve decoded link metadata and any fields from a previous attempt.
    }
  }
  return best;
}

async function fetchTicketingDraft(url: string, platform: Exclude<TicketingPlatform, "damai">): Promise<ImportDraft> {
  const fallback = basicUrlDraft(url, platform);
  try {
    const readerUrl = `https://r.jina.ai/http://${url.replace(/^https?:\/\//i, "")}`;
    const response = await fetchWithTimeout(readerUrl, 14000);
    if (!response.ok) throw new Error(`${platform} 页面读取失败：${response.status}`);
    const pageText = await response.text();
    return {
      ...fallback,
      ...parseTicketingReaderText(pageText, url, platform),
      sourceUrl: url,
      sourceChannel: platform,
    };
  } catch {
    return fallback;
  }
}

export function parseTicketingReaderText(text: string, url: string, platform: TicketingPlatform): Partial<ImportDraft> {
  if (platform === "damai") {
    return { ...parseDamaiReaderText(text, url), sourceChannel: "damai", sourceUrl: url };
  }
  const structuredTitle =
    jsonStringForKey(text, "itemName") ||
    jsonStringForKey(text, "performanceName") ||
    jsonStringForKey(text, "showName") ||
    jsonStringForKey(text, "projectName");
  const readerTitle =
    /Title:\s*(.+)/i.exec(text)?.[1]?.trim() ||
    /#\s+(.+)/.exec(text)?.[1]?.trim() ||
    /(?:演出名称|项目名称)[:：]\s*([^\n]+)/.exec(text)?.[1]?.trim() ||
    "";
  const title = cleanupTicketingTitle(structuredTitle || readerTitle, platform);
  const showTime =
    jsonStringForKey(text, "showTime") ||
    jsonStringForKey(text, "startTime") ||
    jsonStringForKey(text, "performanceTime") ||
    jsonStringForKey(text, "showDate") ||
    /(?:演出时间|演出日期|^\s*时间)[:：]\s*([^\n]+)/m.exec(text)?.[1] ||
    "";
  const venue = cleanVenue(
    jsonStringForKey(text, "venueName") ||
    jsonStringForKey(text, "stadiumName") ||
    jsonStringForKey(text, "venueTitle") ||
    /(?:演出场馆|场馆|演出地点|地点)[:：]\s*([^\n]+)/.exec(text)?.[1] ||
    "",
  );
  const city = normalizeCity(
    jsonStringForKey(text, "venueCityName") ||
    jsonStringForKey(text, "cityName") ||
    inferCity(`${title} ${venue} ${text}`),
  );
  const priceLine =
    jsonStringForKey(text, "priceRange") ||
    /(?:票档|票价)[:：]\s*([^\n]+)/.exec(text)?.[1] ||
    "";
  const posterUrl = findTicketingPoster(text);
  const date = normalizeDate(showTime);
  const fields = [title, date, venue, posterUrl].filter(Boolean).length;
  return {
    ...ticketChoices(text),
    title: title || (platform === "fenwandao" ? "纷玩岛项目" : "票星球项目"),
    category: /音乐节|festival/i.test(title) ? "festival" : "concert",
    status: normalizeStatus(undefined, date),
    date,
    time: normalizeTime(showTime),
    city,
    venue,
    artists: inferArtists(title),
    publicPriceRange: priceLine.slice(0, 120),
    posterUrl: posterUrl || undefined,
    sourceChannel: platform,
    sourceUrl: url,
    importConfidence: fields >= 4 ? 0.94 : fields >= 3 ? 0.86 : fields >= 2 ? 0.72 : 0.3,
  };
}

function cleanupTicketingTitle(value: string, platform: TicketingPlatform) {
  const platformName = platform === "fenwandao" ? "纷玩岛" : platform === "piaoxingqiu" ? "票星球" : "大麦";
  return cleanupDamaiTitle(value)
    .replace(new RegExp(`(?:\\s*[-—–_|｜]\\s*)?${platformName}(?:官网|官方)?\\s*$`, "i"), "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function parseDamaiReaderText(text: string, url: string): Partial<ImportDraft> {
  const structuredTitle = jsonStringForKey(text, "itemName");
  const readerTitle =
    /Title:\s*(.+)/i.exec(text)?.[1]?.trim() ||
    /#\s+(.+)/.exec(text)?.[1]?.trim() ||
    /项目名称[:：]\s*([^\n]+)/.exec(text)?.[1]?.trim() ||
    "";
  const title = cleanupDamaiTitle(structuredTitle || getDamaiLinkTitle(url) || readerTitle);
  const showTime =
    jsonStringForKey(text, "showTime") ||
    /演出时间[:：]\s*([^\n]+)/.exec(text)?.[1] ||
    /(?:^|\n)\s*时间[:：]\s*([^\n]+)/.exec(text)?.[1] ||
    "";
  const date = normalizeDate(showTime);
  const venue = cleanVenue(
    jsonStringForKey(text, "venueName") ||
    /演出场馆[:：]\s*([^\n]+)/.exec(text)?.[1] ||
    /(?:^|\n)\s*场馆[:：]\s*([^\n]+)/.exec(text)?.[1] ||
    "",
  );
  const city = normalizeCity(
    jsonStringForKey(text, "venueCityName") ||
    jsonStringForKey(text, "cityName") ||
    inferCity(title || venue || text || url),
  );
  const priceLine =
    jsonStringForKey(text, "priceRange") ||
    /票档[:：]\s*([^\n]+)/.exec(text)?.[1] ||
    /票价[:：]\s*([^\n]+)/.exec(text)?.[1] ||
    "";
  const posterUrl = findDamaiPoster(text);
  const seatMapUrl = findDamaiSeatMap(text);
  const artists = inferArtists(title);
  const structuredFields = [structuredTitle, venue, posterUrl].filter(Boolean).length;

  return {
    ...ticketChoices(text),
    title: title || "大麦项目",
    category: /音乐节|festival/i.test(title) ? "festival" : "concert",
    status: normalizeStatus(undefined, date),
    date,
    time: normalizeTime(showTime),
    city,
    venue,
    address: jsonStringForKey(text, "venueAddr") || undefined,
    artists,
    publicPriceRange: priceLine.slice(0, 120),
    posterUrl: posterUrl || undefined,
    seatMapUrl: seatMapUrl || undefined,
    importConfidence: structuredFields >= 3 ? 0.96 : structuredFields >= 2 ? 0.9 : date || venue ? 0.78 : title && title !== "大麦项目" ? 0.55 : 0.25,
  };
}


function jsonStringForKey(text: string, key: string) {
  const match = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, "i").exec(text);
  if (!match) return "";
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return match[1].replace(/\\\//g, "/").replace(/\\n/g, " ").trim();
  }
}

function allJsonStringsForKey(text: string, key: string) {
  const values: string[] = [];
  const regex = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, "gi");
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    try {
      values.push(JSON.parse(`"${match[1]}"`) as string);
    } catch {
      values.push(match[1].replace(/\\\//g, "/"));
    }
  }
  return values;
}

function findTicketingPoster(text: string) {
  for (const key of ["itemPic", "posterUrl", "posterPic", "verticalPic", "projectPic", "coverUrl", "coverImage", "imageUrl", "performancePic"]) {
    const value = cleanImageUrl(jsonStringForKey(text, key));
    if (isUsablePoster(value)) return value;
  }
  for (const key of ["picUrl", "image", "url"]) {
    const value = allJsonStringsForKey(text, key).map(cleanImageUrl).find(isUsablePoster);
    if (value) return value;
  }
  return bestMarkdownImage(text, false);
}

function findDamaiPoster(text: string) {
  for (const key of ["itemPic", "posterUrl", "posterPic", "verticalPic", "projectPic"]) {
    const value = cleanImageUrl(jsonStringForKey(text, key));
    if (isUsablePoster(value)) return value;
  }
  const structured = allJsonStringsForKey(text, "picUrl").map(cleanImageUrl).find(isUsablePoster);
  return structured || bestMarkdownImage(text, false);
}

function findDamaiSeatMap(text: string) {
  for (const key of ["seatMapUrl", "seatMapPic", "seatPic", "seatImg", "venueMap", "venueMapUrl", "areaMap", "areaMapUrl", "mapPic"]) {
    const value = cleanImageUrl(jsonStringForKey(text, key));
    if (isUsableImage(value)) return value;
  }
  for (const key of ["seatImages", "performSeatImages"]) {
    const value = allJsonArrayImagesForKey(text, key).find(isUsableImage);
    if (value) return value;
  }
  return bestMarkdownImage(text, true);
}

function allJsonArrayImagesForKey(text: string, key: string) {
  const bracket = new RegExp(`"${key}"\\s*:\\s*\\[([^\\]]*)\\]`, "gi");
  const matches: string[] = [];
  let chunk: RegExpExecArray | null;
  while ((chunk = bracket.exec(text))) {
    const quoted = /"(https?:[^"]+)"/g;
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = quoted.exec(chunk[1]))) {
      const image = cleanImageUrl(urlMatch[1]);
      if (image) matches.push(image);
    }
  }
  return matches;
}

function bestMarkdownImage(text: string, seatMap: boolean) {
  const candidates: Array<{ url: string; score: number }> = [];
  const regex = /!\[[^\]]*]\((https?:\/\/[^)\s]+)\)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    const url = cleanImageUrl(match[1]);
    if (!isUsableImage(url)) continue;
    const nearby = text.slice(Math.max(0, match.index - 260), Math.min(text.length, regex.lastIndex + 260));
    let score = /img\.alicdn\.com|gw\.alicdn\.com/i.test(url) ? 2 : 0;
    if (/bao\/uploaded|item|perform|project|poster/i.test(url)) score += 4;
    if (seatMap) {
      score += /座位图|座位分布|票区图|座位示意|场馆图|看台分布|区域图/.test(nearby) ? 12 : -5;
    } else {
      if (/海报|项目图片|演出图片|itemPic|主图/.test(nearby)) score += 7;
      if (/座位图|票区图|二维码|服务说明/.test(nearby)) score -= 8;
    }
    candidates.push({ url, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.score > 0 ? candidates[0].url : "";
}

function cleanImageUrl(value: string) {
  let url = String(value || "").trim().replace(/\\\//g, "/").replace(/&amp;/g, "&");
  if (url.startsWith("//")) url = `https:${url}`;
  // Alibaba's /bao/uploaded/ image proxy uses a full nested https URL.
  // Keep the original URL (including its format/quality suffix) verbatim.
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

function isUsableImage(url: string) {
  return Boolean(url) && !/qcode|qrcode|projqcode|logo|avatar|icon|45-45|service/i.test(url);
}

function isUsablePoster(url: string) {
  return isUsableImage(url) && !/seat|area[_-]?map|venue[_-]?map/i.test(url);
}

function cleanVenue(value: string) {
  const text = String(value || "").trim();
  const cleaned = text.replace(/<[^>]*>/g, "").trim();
  return (cleaned.includes("|") ? cleaned.split("|").pop() || cleaned : cleaned).trim();
}

function normalizeCity(value: string) {
  const city = String(value || "").trim();
  return city.replace(/市$/, "");
}

function basicUrlDraft(url: string, sourceChannel: ImportDraft["sourceChannel"] = ""): ImportDraft {
  const platform = sourceChannel || detectTicketingPlatform(url);
  const title = platform === "damai" ? "大麦项目" : platform === "fenwandao" ? "纷玩岛项目" : platform === "piaoxingqiu" ? "票星球项目" : "链接导入项目";
  return {
    id: createId("draft"),
    title,
    category: "concert",
    status: "planned",
    date: "",
    city: "",
    venue: "",
    artists: [],
    sourceChannel: platform,
    sourceUrl: url,
    importConfidence: 0.25,
  };
}

function parsePlainTextDraft(text: string): ImportDraft {
  const lines = text.split(/\n/).map((line) => line.trim()).filter(Boolean);
  const firstLine = lines.find((line) => !/^(大麦|纷玩岛|票星球|演出详情|订单详情)$/.test(line)) || "文本导入项目";
  const firstSession = ticketChoices(text).sessions[0];
  const date = firstSession?.date || "";
  const category: EventCategory = /音乐节/i.test(text) ? "festival" : "concert";
  const status: EventStatus = normalizeStatus(undefined, date);
  const venue = /(?:演出场馆|场馆|演出地点|地点)[:：]?\s*([^\n]+)/.exec(text)?.[1]?.trim() || "";
  const publicPriceRange = /(?:票档|票价)[:：]?\s*([^\n]+)/.exec(text)?.[1]?.trim() || "";
  const sourceChannel: ImportDraft["sourceChannel"] = /纷玩岛/.test(text) ? "fenwandao" : /票星球/.test(text) ? "piaoxingqiu" : /大麦/.test(text) ? "damai" : "";
  const usefulFields = [date, venue, inferCity(text)].filter(Boolean).length;
  return {
    id: createId("draft"),
    title: firstLine.slice(0, 80),
    category,
    status,
    date,
    time: firstSession?.time,
    city: inferCity(text),
    venue,
    artists: inferArtists(firstLine),
    publicPriceRange: publicPriceRange.slice(0, 120),
    sourceChannel,
    importConfidence: usefulFields >= 2 ? 0.62 : 0.45,
  };
}

function normalizeDate(text: string) {
  const match = /(\d{4})[./年-]\s*(\d{1,2})[./月-]\s*(\d{1,2})/.exec(text);
  if (!match) return "";
  const [, year, month, day] = match;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function normalizeTime(text: string) {
  const match = /(\d{1,2}):(\d{2})/.exec(text);
  if (!match) return "";
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

function inferCity(text: string) {
  const cities = ["乌鲁木齐", "郑州", "洛阳", "福州", "武汉", "西安", "合肥", "太原", "杭州", "上海", "北京", "广州", "深圳", "南京", "成都", "重庆"];
  return cities.find((city) => text.includes(city)) || "";
}

function inferArtists(title = "") {
  const clean = cleanupDamaiTitle(title)
    .replace(/^[【〖\[][^】〗\]]+[】〗\]]/, "")
    .replace(/\d{4}\s*[「“]/, "「")
    .replace(/世界巡回演唱会.*$/, "")
    .replace(/巡回演唱会.*$/, "")
    .replace(/演唱会.*$/, "")
    .replace(/音乐节.*$/, "")
    .replace(/[「“].*$/, "")
    .replace(/\d{4}\s*$/, "")
    .trim();
  if (!clean || clean.length > 24) return [];
  return clean.split(/\s*\/\s*|\s*、\s*/).filter(Boolean);
}

function fetchWithTimeout(url: string, milliseconds: number) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), milliseconds);
  return fetch(url, { signal: controller.signal }).finally(() => window.clearTimeout(timer));
}
