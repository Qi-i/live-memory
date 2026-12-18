import type { AMapGeocoderInstance, AMapLngLatLike, AMapNamespace } from "./amap";
import type { EventRecord } from "./domain";

type Position = [number, number];

// Existing archive city-center references, shared by the archive and the share
// canvas. These are city markers, never inferred venue coordinates.
const cityCenters: Readonly<Record<string, readonly [number, number]>> = {
  北京: [116.4, 39.9], 上海: [121.47, 31.23], 广州: [113.27, 23.13], 深圳: [114.06, 22.54],
  成都: [104.07, 30.67], 重庆: [106.55, 29.56], 西安: [108.94, 34.34], 武汉: [114.31, 30.59],
  南京: [118.8, 32.06], 杭州: [120.16, 30.27], 苏州: [120.58, 31.3], 天津: [117.2, 39.12],
  郑州: [113.63, 34.75], 长沙: [112.94, 28.23], 青岛: [120.38, 36.07], 济南: [117.12, 36.65],
  昆明: [102.83, 25.04], 厦门: [118.09, 24.48], 福州: [119.3, 26.08], 南昌: [115.86, 28.68],
  合肥: [117.23, 31.82], 沈阳: [123.43, 41.8], 哈尔滨: [126.64, 45.76], 长春: [125.32, 43.82],
  乌鲁木齐: [87.62, 43.83], 拉萨: [91.13, 29.65], 兰州: [103.84, 36.06], 西宁: [101.78, 36.62],
  银川: [106.23, 38.49], 呼和浩特: [111.75, 40.84], 海口: [110.2, 20.04], 三亚: [109.51, 18.25],
};

export function cityCoordinateKey(label: string) {
  return label.trim().replace(/市$/u, "").trim().toLowerCase();
}

export function cityCenter(label: string): Position | undefined {
  const key = cityCoordinateKey(label);
  const center = Object.prototype.hasOwnProperty.call(cityCenters, key) ? cityCenters[key] : undefined;
  return center ? [...center] : undefined;
}

function validPosition(lng: unknown, lat: unknown): Position | undefined {
  return typeof lng === "number" && typeof lat === "number" &&
    Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90
    ? [lng, lat] : undefined;
}

export type ShareMapPoint = { key: string; position: Position; title: string; date: string };
type ShareCity = { key: string; label: string; date: string; position?: Position; coordinateDate?: string };

export function collectShareCities(records: EventRecord[]) {
  const cities = new Map<string, ShareCity>();
  for (const record of records) {
    const label = record.city.trim();
    const key = cityCoordinateKey(label);
    if (!key) continue;
    const city = cities.get(key) ?? { key, label, date: record.date };
    if (record.date.localeCompare(city.date) < 0) {
      city.label = label;
      city.date = record.date;
    }
    const position = validPosition(record.coordinates?.lng, record.coordinates?.lat);
    if (position && (!city.coordinateDate || record.date.localeCompare(city.coordinateDate) < 0)) {
      city.position = position;
      city.coordinateDate = record.date;
    }
    cities.set(key, city);
  }
  return [...cities.values()];
}

export function shareCityFingerprint(cities: ShareCity[]) {
  return JSON.stringify(cities.slice().sort((a,b)=>a.key.localeCompare(b.key,"zh-CN"))
    .map(({key,label,date,position})=>[key,label,date,position]));
}

const cacheBySdk = new WeakMap<AMapNamespace, Map<string, Position>>();

export function shareCityPlan(AMap: AMapNamespace, cities: ShareCity[]) {
  const cache = cacheBySdk.get(AMap) ?? new Map<string, Position>();
  cacheBySdk.set(AMap, cache);
  const known: ShareMapPoint[] = [];
  const pending: ShareCity[] = [];
  for (const city of cities) {
    const position = city.position ?? cityCenter(city.label) ?? cache.get(city.key);
    if (position) known.push(toPoint(city, position));
    else pending.push(city);
  }
  return { known, pending };
}

function toPoint(city: ShareCity, position: Position): ShareMapPoint {
  return { key: city.key, position, title: city.label, date: city.date };
}

function bounded<T>(start: (finish: (value: T) => void) => void, fallback: T, signal: AbortSignal): Promise<T> {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve(fallback); return; }
    function finish(value: T) {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      resolve(value);
    }
    function abort() { finish(fallback); }
    const timer = setTimeout(abort, 4000);
    signal.addEventListener("abort", abort, { once:true });
    try { start(finish); } catch { finish(fallback); }
  });
}

function tuple(location?: AMapLngLatLike | Position): Position | undefined {
  if (!location) return undefined;
  if (Array.isArray(location)) return validPosition(location[0], location[1]);
  return validPosition(
    typeof location.getLng === "function" ? location.getLng() : location.lng,
    typeof location.getLat === "function" ? location.getLat() : location.lat,
  );
}

type LookupResult = Position | "unmatched" | "unavailable";

function lookup(geocoder: AMapGeocoderInstance, query: string, signal: AbortSignal) {
  return bounded<LookupResult>((finish) => {
    geocoder.getLocation(query, (status, result) => {
      if (status === "no_data") { finish("unmatched"); return; }
      if (status !== "complete" || (result?.info && result.info !== "OK")) { finish("unavailable"); return; }
      try { finish(tuple(result?.geocodes?.[0]?.location) ?? "unmatched"); }
      catch { finish("unavailable"); }
    });
  },"unavailable",signal);
}

export async function resolveUnknownShareCities(AMap: AMapNamespace, cities: ShareCity[], signal: AbortSignal) {
  const points: ShareMapPoint[] = [];
  let unmatched = 0;
  let unavailable = 0;
  if (!cities.length) return { points, unmatched, unavailable };
  if (!AMap.Geocoder && AMap.plugin) {
    await bounded<void>((finish)=>AMap.plugin?.("AMap.Geocoder",()=>finish(undefined)),undefined,signal);
  }
  if (!AMap.Geocoder || signal.aborted) return { points, unmatched, unavailable: cities.length };
  let geocoder: AMapGeocoderInstance;
  try { geocoder = new AMap.Geocoder({ city:"全国" }); }
  catch { return { points, unmatched, unavailable: cities.length }; }
  for (let offset=0; offset<cities.length; offset+=2) {
    const slice = cities.slice(offset,offset+2);
    if (signal.aborted) { unavailable += cities.length-offset; break; }
    const results = await Promise.all(slice.map(async(city)=>{
      const result = await lookup(geocoder,city.label,signal);
      return result === "unmatched" && !city.label.endsWith("市") && !signal.aborted
        ? lookup(geocoder,`${city.label}市`,signal)
        : result;
    }));
    for (const [index,result] of results.entries()) {
      if (result === "unmatched") unmatched++;
      else if (result === "unavailable") unavailable++;
      else if (!signal.aborted) {
        const city = slice[index];
        cacheBySdk.get(AMap)?.set(city.key,result);
        points.push(toPoint(city,result));
      }
    }
    // A failed batch usually means entitlement or network failure; don't keep
    // sending the rest of the list to a provider that is currently unavailable.
    if (results.every(result=>result==="unavailable")) {
      unavailable += cities.length-offset-slice.length;
      break;
    }
  }
  return { points, unmatched, unavailable };
}
