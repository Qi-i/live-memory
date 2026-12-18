import { effectiveStatus, statusLabels, type EventRecord } from "../../domain";
import { hasArchiveArtist } from "./archiveBrowse";
import { isWatchedRealRecord } from "./describeRealArchive";

export interface ArchiveFacets {
  status: "all" | EventRecord["status"];
  year: string;
  city: string;
  category: string;
  artist: string;
}

export const emptyArchiveFacets: ArchiveFacets = {
  status: "all", year: "", city: "", category: "", artist: "",
};

export const insightStatusLabels = { ...statusLabels, cancelled:"已取消", refunded:"已退款" };
export type InsightStatus = keyof typeof insightStatusLabels;
export type InsightFacets = Omit<ArchiveFacets,"status"> & { status:"all"|InsightStatus };

/** A cancellation or refund takes precedence over date-derived attendance. */
export function insightStatus(row: EventRecord, now = new Date()): InsightStatus {
  if(row.recordState==="cancelled"||row.recordState==="refunded")return row.recordState;
  return effectiveStatus(row,now);
}

export function countArchiveFacets(f: InsightFacets): number {
  return [f.status !== "all", f.year, f.city, f.category, f.artist].filter(Boolean).length;
}

function matchesArchiveDimensions(row:EventRecord,f:InsightFacets):boolean {
  return (!f.year || row.date.startsWith(f.year + "-"))
    && (!f.city || row.city.trim() === f.city)
    && (!f.category || row.category === f.category)
    && (!f.artist || hasArchiveArtist(row, f.artist));
}

export function matchesArchiveFacets(row: EventRecord, f: ArchiveFacets): boolean {
  return (f.status === "all" || (f.status === "watched"
    ? isWatchedRealRecord(row) : effectiveStatus(row) === f.status))
    && matchesArchiveDimensions(row,f);
}

/** Same dimensions as browsing; scope for statistics, map, ranking and export
 * includes canceled/refunded records under their own status, never as visits. */
export function matchesInsightFacets(row:EventRecord,f:InsightFacets,now=new Date()):boolean {
  return (f.status==="all"||insightStatus(row,now)===f.status)&&matchesArchiveDimensions(row,f);
}
