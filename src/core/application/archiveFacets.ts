import { effectiveStatus, type EventRecord } from "../../domain";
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

export function countArchiveFacets(f: ArchiveFacets): number {
  return [f.status !== "all", f.year, f.city, f.category, f.artist].filter(Boolean).length;
}

/** Used by the archive, statistics and city pages, including lineup-only artist
 * credits and the archive's effective (rather than raw) attendance status. */
export function matchesArchiveFacets(row: EventRecord, f: ArchiveFacets): boolean {
  return (f.status === "all" || (f.status === "watched"
    ? isWatchedRealRecord(row) : effectiveStatus(row) === f.status))
    && (!f.year || row.date.startsWith(f.year + "-"))
    && (!f.city || row.city.trim() === f.city)
    && (!f.category || row.category === f.category)
    && (!f.artist || hasArchiveArtist(row, f.artist));
}
