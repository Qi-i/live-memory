import {
  ArrowDownWideNarrow,
  Download,
  Grid3X3,
  LayoutTemplate,
  MapPinned,
  Maximize2,
  Minus,
  Palette,
  Plus,
  Rows3,
  Search,
  Ticket,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { BrandLockup, BrandMark } from "./brand";
import type { EventCategory, EventRecord, MapConfig } from "./domain";
import { categoryLabels, effectiveStatus, primaryMedia } from "./domain";
import { loadAmap, type AMapNamespace } from "./amap";
import { collectShareCities, resolveUnknownShareCities, shareCityFingerprint, shareCityPlan, type ShareMapPoint } from "./cityCoordinates";
import { loadMediaImage, preloadPrimaryRecordMedia, useCachedMediaSrc } from "./mediaCache";
import "./shareStudio.css";
import { useDialogBehavior } from "./ui/useDialogBehavior";
import { curateFeaturedRecords } from "./ui/real/curateFeaturedRecords";
import { fivePosterGeometry } from "./shareEditorialGeometry";

export type ShareFormat =
  | "adaptive-landscape"
  | "adaptive-portrait"
  | "landscape-4-3"
  | "landscape-16-9"
  | "portrait-3-4"
  | "portrait-9-16"
  | "square"
  | "long";
type ShareLayout = "wall" | "tickets" | "timeline" | "magazine" | "cities";
type SharePalette = "jade" | "midnight" | "paper" | "sunset" | "graphite" | "mist" | "forest" | "champagne" | "plum" | "silver";
type ScopeMode = "all" | "range" | "manual";
type ItemLimit = 12 | 20 | 30 | "all";
type SortMode = "date-desc" | "date-asc";

type Rect = { x: number; y: number; width: number; height: number };
type PosterSlot = { record: EventRecord; rect: Rect; emphasis?: "hero" | "feature" | "normal"; editorial?: true };
type TimelineBand = { label: string; count: number; rect: Rect; headerHeight: number; slots: PosterSlot[] };
type CityChip = { label: string; count: number };

interface ShareStudioProps {
  records: EventRecord[];
  initialHeadline?: string;
  experience?: "v3";
  format: ShareFormat;
  setFormat: (format: ShareFormat) => void;
  mapSettings: MapConfig;
  onOpenMapSettings: () => void;
  onClose: () => void;
}

interface PaletteDefinition {
  background: [string, string];
  surface: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  border: string;
}

interface CanvasSpec {
  format: ShareFormat;
  width: number;
  height: number;
  padding: number;
  headerHeight: number;
  footerHeight: number;
}

type PosterDetails = {date: boolean; title: boolean; city: boolean; artists: boolean};
const DEFAULT_DETAILS: PosterDetails = {date:true,title:true,city:false,artists:false};
const NO_DETAILS: PosterDetails = {date:false,title:false,city:false,artists:false};

interface ExportOptions {
  records: EventRecord[];
  format: ShareFormat;
  layout: ShareLayout;
  palette: SharePalette;
  headline: string;
  showDetails: PosterDetails;
  showBrand: boolean;
  showStats: boolean;
  sortMode: SortMode;
  mapSnapshot?: HTMLCanvasElement | null;
}

const categoryOptions: EventCategory[] = ["concert", "festival", "livehouse", "theatre", "other"];

const layoutOptions: Array<{ value: ShareLayout; label: string; description: string; icon: ReactNode }> = [
  { value: "wall", label: "密集海报墙", description: "按原比例紧密拼接，适合一次分享很多现场", icon: <Grid3X3 /> },
  { value: "tickets", label: "票根聚合", description: "把海报色彩、日期、场馆与座位整理成磨砂票根", icon: <Ticket /> },
  { value: "timeline", label: "时间长卷", description: "按年份分带，突出观演经历的时间脉络", icon: <Rows3 /> },
  { value: "magazine", label: "编目杂志", description: "主视觉、次重点与密集补位形成清晰层级", icon: <LayoutTemplate /> },
  { value: "cities", label: "城市路线", description: "真实高德地图配合密集海报，按现场顺序呈现城市足迹", icon: <MapPinned /> },
];

const paletteOptions: Array<{ value: SharePalette; label: string }> = [
  { value: "jade", label: "翡翠绿" },
  { value: "midnight", label: "深海蓝" },
  { value: "paper", label: "极简白" },
  { value: "sunset", label: "暖砂金" },
  { value: "graphite", label: "石墨黑" },
  { value: "mist", label: "雾霭蓝灰" },
  { value: "forest", label: "深林绿" },
  { value: "champagne", label: "香槟米" },
  { value: "plum", label: "午夜紫灰" },
  { value: "silver", label: "冷银" },
];

const palettes: Record<SharePalette, PaletteDefinition> = {
  jade: {
    background: ["#e5f7ef", "#74bca9"], surface: "#f5fbf8", text: "#10201b", muted: "#4d6f64",
    accent: "#0b8f78", accentSoft: "#dfff4f", border: "rgba(11, 86, 73, .18)",
  },
  midnight: {
    background: ["#07151a", "#18384a"], surface: "#102129", text: "#f7fffb", muted: "#9bb1b3",
    accent: "#63dfca", accentSoft: "#dfff4f", border: "rgba(255, 255, 255, .22)",
  },
  paper: {
    background: ["#f8f4eb", "#dfd8ca"], surface: "#fffdf7", text: "#191d1c", muted: "#6e7470",
    accent: "#167e6e", accentSoft: "#d8b17a", border: "rgba(24, 31, 29, .16)",
  },
  sunset: {
    background: ["#f5e5d2", "#c78565"], surface: "#fff5e9", text: "#2d1c19", muted: "#78584f",
    accent: "#8e3d31", accentSoft: "#f0be65", border: "rgba(74, 35, 28, .2)",
  },
  graphite: {
    background: ["#101416", "#303638"], surface: "#1c2224", text: "#f4f5f2", muted: "#aab2ae",
    accent: "#91b7ad", accentSoft: "#d4dcc8", border: "rgba(255, 255, 255, .18)",
  },
  mist: {
    background: ["#e5ecee", "#a7b7bd"], surface: "#f7f9f9", text: "#172126", muted: "#65767d",
    accent: "#557d86", accentSoft: "#d5e8e4", border: "rgba(35, 61, 69, .16)",
  },
  forest: {
    background: ["#0c211b", "#36574a"], surface: "#17342b", text: "#f4f7f1", muted: "#a8bbb3",
    accent: "#79c5aa", accentSoft: "#d9d2a0", border: "rgba(255, 255, 255, .18)",
  },
  champagne: {
    background: ["#f5efe5", "#c9baa4"], surface: "#fffaf2", text: "#2d2822", muted: "#7b6e60",
    accent: "#8b7150", accentSoft: "#e0c88d", border: "rgba(72, 57, 40, .17)",
  },
  plum: {
    background: ["#19151d", "#4c4050"], surface: "#29232e", text: "#faf7fb", muted: "#b6aabb",
    accent: "#bba8c0", accentSoft: "#d8d0bd", border: "rgba(255, 255, 255, .18)",
  },
  silver: {
    background: ["#eef1f2", "#bcc5ca"], surface: "#fbfcfc", text: "#1c2428", muted: "#69777e",
    accent: "#617d89", accentSoft: "#d6e3df", border: "rgba(39, 60, 69, .16)",
  },
};

export function ShareStudio({ records, experience, initialHeadline, format, setFormat, mapSettings, onOpenMapSettings, onClose }: ShareStudioProps) {
  const [showPrivateTicketInfo,setShowPrivateTicketInfo]=useState(!initialHeadline);
  const eligibleRecords = useMemo(
    () => records
      .filter(record => !record.deletedAt)
      .map(record=>showPrivateTicketInfo?record:{...record,seat:undefined,price:null,publicPriceRange:undefined,companions:[],note:undefined,address:undefined,media:record.media.filter(media=>media.kind==="poster")})
      .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt)),
    [records,showPrivateTicketInfo],
  );
  const earliestDate = eligibleRecords.length ? eligibleRecords[eligibleRecords.length - 1].date : "";
  const latestDate = eligibleRecords.length ? eligibleRecords[0].date : "";
  const [layout, setLayout] = useState<ShareLayout>("wall");
  const [palette, setPalette] = useState<SharePalette>("jade");
  const [headline, setHeadline] = useState(initialHeadline || "");
  const [scope, setScope] = useState<ScopeMode>("all");
  const [itemLimit, setItemLimit] = useState<ItemLimit>("all");
  const [sortMode, setSortMode] = useState<SortMode>("date-desc");
  const [categories, setCategories] = useState<Set<EventCategory>>(() => new Set<EventCategory>());
  const [startDate, setStartDate] = useState(earliestDate);
  const [endDate, setEndDate] = useState(latestDate);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(eligibleRecords.map((record) => record.id)));
  const [selectionQuery, setSelectionQuery] = useState("");
  const [showDetails, setShowDetails] = useState<PosterDetails>(experience === "v3" ? DEFAULT_DETAILS : NO_DETAILS);
  const [showBrand, setShowBrand] = useState(true);
  const [showStats, setShowStats] = useState(true);
  const [allowMissingPosters, setAllowMissingPosters] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [preparing, setPreparing] = useState(true);
  const [error, setError] = useState("");
  const [fitScale, setFitScale] = useState(0.5);
  const [manualScale, setManualScale] = useState<number | null>(null);
  const previewAreaRef = useRef<HTMLElement | null>(null);
  const exactPreviewRef = useRef<HTMLCanvasElement | null>(null);
  const [renderedPreviewOptions,setRenderedPreviewOptions] = useState<ExportOptions | null>(null);

  const years = useMemo(
    () => Array.from(new Set(eligibleRecords.map((record) => record.date.slice(0, 4)).filter(Boolean))).sort((a, b) => b.localeCompare(a)),
    [eligibleRecords],
  );

  const categoryCounts = useMemo(() => {
    const counts = new Map<EventCategory, number>();
    categoryOptions.forEach((category) => counts.set(category, eligibleRecords.filter((record) => record.category === category).length));
    return counts;
  }, [eligibleRecords]);

  useEffect(() => {
    setStartDate((current) => current || earliestDate);
    setEndDate((current) => current || latestDate);
    setSelectedIds((current) => {
      const valid = new Set(eligibleRecords.filter((record) => current.has(record.id)).map((record) => record.id));
      return valid.size ? valid : new Set(eligibleRecords.map((record) => record.id));
    });
  }, [earliestDate, latestDate, eligibleRecords]);

  const categoryFilteredRecords = useMemo(() => {
    if (!categories.size) return eligibleRecords;
    return eligibleRecords.filter((record) => categories.has(record.category));
  }, [categories, eligibleRecords]);

  const scopedRecords = useMemo(() => {
    if (scope === "range") {
      return categoryFilteredRecords.filter((record) => (!startDate || record.date >= startDate) && (!endDate || record.date <= endDate));
    }
    if (scope === "manual") return categoryFilteredRecords.filter((record) => selectedIds.has(record.id));
    return categoryFilteredRecords;
  }, [categoryFilteredRecords, endDate, scope, selectedIds, startDate]);

  const sortedRecords = useMemo(() => scopedRecords.slice().sort((a, b) => {
    const order = b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt);
    return sortMode === "date-desc" ? order : -order;
  }), [scopedRecords, sortMode]);

  const [editorialLeadId,setEditorialLeadId]=useState("");
  const selectedRecords = useMemo(()=>{
    const chosen=itemLimit==="all" ? sortedRecords : sortedRecords.slice(0,itemLimit);
    if(layout!=="magazine"||chosen.length!==5||!editorialLeadId)return chosen;
    const lead=chosen.find(record=>record.id===editorialLeadId);
    return lead ? [lead,...chosen.filter(record=>record.id!==lead.id)] : chosen;
  },[editorialLeadId,itemLimit,layout,sortedRecords]);

  const distinctArtistPicks = useMemo(
    () => curateFeaturedRecords(eligibleRecords.filter(record => !record.deletedAt)
      .sort((a,b)=>Number(effectiveStatus(b)==="watched")-Number(effectiveStatus(a)==="watched")),
      record => Boolean(primaryMedia(record,["poster"])), 5),
    [eligibleRecords],
  );

  function selectV3EditorialPicks() {
    // Real records only; never create demo items or mutate archive data.
    if (!distinctArtistPicks.length) return;
    setCategories(new Set<EventCategory>());
    setScope("manual");
    setSelectedIds(new Set(distinctArtistPicks.map(record => record.id)));
    setEditorialLeadId(distinctArtistPicks[0].id);
    setItemLimit("all");
    setLayout("magazine");
    setPalette("paper");
    setHeadline("");
    setShowDetails(NO_DETAILS);
    setShowBrand(false);
    setShowStats(false);
    setFormat("landscape-16-9");
  }

  function selectV3AllArchive() {
    setCategories(new Set<EventCategory>());
    setScope("all");
    setSelectedIds(new Set(eligibleRecords.map(record => record.id)));
    setItemLimit("all");
    setLayout("wall");
    // Portrait collage protects poster readability with large live archives.
    setFormat("adaptive-portrait");
    setPalette("jade");
    setHeadline(initialHeadline || "");
  }

  function selectV3TicketAlbum() {
    selectV3AllArchive();
    setLayout("tickets");
    setPalette("champagne");
    setHeadline("");
    setFormat("adaptive-portrait");
    setShowDetails(DEFAULT_DETAILS);
  }

  function selectV3LongTimeline() {
    selectV3AllArchive();
    setLayout("timeline");
    setPalette("graphite");
    setHeadline("");
    setFormat("long");
    setShowDetails(DEFAULT_DETAILS);
  }

  function selectV3CityStory() {
    selectV3AllArchive();
    setLayout("cities");
    setPalette("paper");
    setHeadline("");
    setFormat("adaptive-landscape");
    setShowDetails(DEFAULT_DETAILS);
  }

  const visibleSelectionRecords = useMemo(() => {
    const query = selectionQuery.trim().toLowerCase();
    if (!query) return categoryFilteredRecords;
    return categoryFilteredRecords.filter((record) => [record.title, record.city, record.venue, record.artists.join(" "), record.date]
      .join(" ").toLowerCase().includes(query));
  }, [categoryFilteredRecords, selectionQuery]);

  const period = useMemo(() => formatPeriod(selectedRecords), [selectedRecords]);
  const watched = selectedRecords.filter((record) => effectiveStatus(record) === "watched").length;
  const cities = new Set(selectedRecords.map((record) => record.city).filter(Boolean)).size;
  const shareSummary = formatShareSummary(selectedRecords);
  const shareHeadline = headline.trim() || shareSummary;
  const spec = useMemo(
    () => getCanvasSpec(format, selectedRecords.length, layout, selectedRecords, showStats, Boolean(headline.trim())),
    [format, layout, selectedRecords, showStats, headline],
  );
  const effectiveScale = manualScale ?? fitScale;
  const previewOptions = useMemo<ExportOptions>(()=>({
    records:selectedRecords,format,layout,palette,headline:headline.trim(),
    showDetails,showBrand,showStats,sortMode,
  }),[selectedRecords,format,layout,palette,headline,showDetails,showBrand,showStats,sortMode]);
  useEffect(()=>{
    if(preparing||!selectedRecords.length||layout==="cities")return;
    const abort=new AbortController();
    void renderShareCanvas(previewOptions,abort.signal).then(canvas=>{
      const host=exactPreviewRef.current;
      if(abort.signal.aborted||!host)return;
      host.width=canvas.width;host.height=canvas.height;
      host.getContext("2d")?.drawImage(canvas,0,0);
      setRenderedPreviewOptions(previewOptions);
    }).catch(error=>{if(!abort.signal.aborted)console.warn("Share preview canvas unavailable",error);});
    return()=>abort.abort();
  },[preparing,previewOptions,selectedRecords.length,layout]);

  const recalculateFit = useCallback(() => {
    const area = previewAreaRef.current;
    if (!area) return;
    const bounds = area.getBoundingClientRect();
    const availableWidth = Math.max(180, bounds.width - 52);
    const toolbarHeight = 54;
    const availableHeight = Math.max(180, bounds.height - toolbarHeight - 40);
    const next = format === "long"
      ? Math.min(1, availableWidth / spec.width)
      : Math.min(1, availableWidth / spec.width, availableHeight / spec.height);
    setFitScale(clamp(next, 0.05, 1));
  }, [format, spec.height, spec.width]);

  useLayoutEffect(() => {
    const area = previewAreaRef.current;
    if (!area) return;
    setManualScale(null);
    recalculateFit();
    const observer = new ResizeObserver(recalculateFit);
    observer.observe(area);
    return () => observer.disconnect();
  }, [format, layout, recalculateFit, selectedRecords.length]);

  const requestClose = () => { if (!saving) onClose(); };
  const shareRef = useDialogBehavior<HTMLElement>({ onClose: requestClose, allowEscape: !saving, focusSelector: 'button[aria-label="退出分享制作"]' });

  useEffect(() => {
    let active = true;
    setPreparing(true);
    // Share compositions use the primary poster from every selected record. Warm
    // those exact assets before mounting the dense canvas so the preview appears
    // as one composition instead of progressively refetching a few late posters.
    void preloadPrimaryRecordMedia(selectedRecords).finally(() => {
      if (active) setPreparing(false);
    });
    return () => { active = false; };
  }, [selectedRecords]);

  function toggleCategory(category: EventCategory) {
    setCategories((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  function toggleRecord(recordId: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
  }

  function selectYear(year: string) {
    setScope("range");
    setStartDate(`${year}-01-01`);
    setEndDate(`${year}-12-31`);
  }

  function nudgeScale(delta: number) {
    setManualScale((current) => clamp((current ?? fitScale) + delta, 0.18, 1.35));
  }

  async function savePng() {
    if (saving || !selectedRecords.length) return;
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      if(experience==="v3" && !allowMissingPosters){
        // Checking the shared decoded-media cache is essential: a browser
        // can show a remote <img> yet be unable to draw it into a PNG due to
        // CDN CORS. Never silently substitute colored placeholders in V3.
        let unavailable=0;
        const inspected=await Promise.all(selectedRecords.map(async record=>{
          const asset=primaryMedia(record);
          if(!asset)return false;
          try{return Boolean(await loadMediaImage(asset));}
          catch{return false;}
        }));
        for(const valid of inspected)if(!valid)unavailable++;
        if(unavailable){
          setError(`有 ${unavailable} 张海报无法取得可导出的原图。可移除缺图场次，或在「配色与显示」中允许占位后重新下载。`);
          return;
        }
      }
      const mapSnapshot = layout === "cities" ? captureShareAmapSurface() : null;
      await exportSharePng({
        records: selectedRecords,
        format,
        layout,
        palette,
        headline: headline.trim(),
        showDetails,
        showBrand,
        showStats,
        sortMode,
        mapSnapshot,
      });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2400);
    } catch (caught) {
      console.error("Share PNG export failed", caught);
      setError("PNG 未能生成。请稍后重试，或减少选入的海报。");
    } finally {
      setSaving(false);
    }
  }

  const previewStyle = {
    width: spec.width,
    height: spec.height,
    transform: `scale(${effectiveScale})`,
    "--share-canvas-width": `${spec.width}px`,
    "--share-canvas-height": `${spec.height}px`,
    "--share-content-x": `${spec.padding}px`,
    "--share-content-y": `${spec.padding + spec.headerHeight}px`,
    "--share-content-width": `${spec.width - spec.padding * 2}px`,
    "--share-content-height": `${spec.height - spec.padding * 2 - spec.headerHeight - spec.footerHeight}px`,
    "--share-padding": `${spec.padding}px`,
    "--share-header-height": `${spec.headerHeight}px`,
    "--share-footer-height": `${spec.footerHeight}px`,
    "--share-title-size": `${shareTitleSize(spec)}px`,
    "--share-meta-size": `${shareMetaSize(spec)}px`,
    "--share-brand-size": `${shareBrandSize(spec)}px`,
    "--share-bg-angle": `${Math.atan2(spec.width,-spec.height)*180/Math.PI}deg`,
  } as CSSProperties;
  const viewportStyle = {
    width: spec.width * effectiveScale,
    height: spec.height * effectiveScale,
  } as CSSProperties;

  return (
    <section ref={shareRef} role="dialog" aria-label="分享工作室" aria-modal="true" className={`share-studio-stage share-theme-${palette}${experience === "v3" ? " is-v3" : ""}`} onMouseDown={(event) => {
      if (event.target === event.currentTarget) requestClose();
    }}>
      {experience === "v3" && <header className="share-workbench-bar">
        <button type="button" className="share-workbench-close" aria-label="退出分享制作" disabled={saving} onClick={requestClose}><X /></button>
        <div><strong>分享工作室</strong><span>{selectedRecords.length} 场 · {spec.width} × {spec.height}</span></div>
        <button className="share-export-button" type="button" disabled={saving || preparing || !selectedRecords.length} onClick={() => void savePng()}>
          <Download />{preparing ? "准备中" : saving ? "生成中" : saved ? "已下载" : "下载 PNG"}
        </button>
      </header>}
      <aside className="share-studio-panel" aria-label="分享图设置">
        {experience !== "v3" && <><header className="share-studio-heading">
          <BrandLockup compact size={38} />
          <button type="button" aria-label="退出分享制作" title="关闭（Esc）" disabled={saving} onClick={requestClose}><X /></button>
        </header>

        <div className="share-intro-copy">
          <span>{experience === "v3" ? "LIVE MEMORY · V3 STORY STUDIO" : "现场分享图"}</span>
          <h2>{experience === "v3" ? "把每一场现场，编成故事" : "选择真正想分享的现场"}</h2>
        </div></>}

        {experience === "v3" && <div className="share-v3-presets" aria-label="V3 快速分享方案">
          <div className="share-v3-preset-intro"><strong>版式</strong></div>
          <div className="share-v3-preset-actions">
            <button type="button" className="share-v3-preset-featured"
              aria-pressed={layout==="magazine" && selectedRecords.length===5} onClick={selectV3EditorialPicks} disabled={!distinctArtistPicks.length}>
              精选画报
            </button>
            <button type="button" aria-pressed={layout==="wall"} onClick={() => setLayout("wall")}>
              海报墙
            </button>
            <button type="button" aria-pressed={layout==="magazine" && selectedRecords.length!==5} onClick={() => setLayout("magazine")}>
              错落海报墙
            </button>
            <button type="button" aria-pressed={layout==="tickets"} onClick={selectV3TicketAlbum}>
              纪念票根
            </button>
            <button type="button" aria-pressed={layout==="timeline"} onClick={selectV3LongTimeline}>
              时间长卷
            </button>
            <button type="button" aria-pressed={layout==="cities"} onClick={selectV3CityStory}>
              城市足迹
            </button>
          </div>
        </div>}

        {experience !== "v3" && <div className="share-studio-summary">
          <strong>{selectedRecords.length}</strong><span>项档案进入成图</span><small>{period} · {cities} 个城市 · {sortMode === "date-desc" ? "最新在前" : "最早在前"}</small>
        </div>}

        <section className="share-control-group">
          <strong>分享标题</strong>
          <input className="share-headline-input" value={headline} maxLength={24} onChange={(event) => setHeadline(event.target.value)} placeholder={shareSummary} />
        </section>
        {layout==="magazine"&&selectedRecords.length===5&&<label className="share-control-group">
          <strong>主海报</strong>
          <select className="share-headline-input" value={selectedRecords[0].id} onChange={event=>setEditorialLeadId(event.target.value)}>
            {selectedRecords.map(record=><option key={record.id} value={record.id}>{record.title}</option>)}
          </select>
        </label>}

        <section className="share-control-group">
          <strong>画布比例</strong>
          <div className="share-format-control">
            {(["adaptive-landscape", "adaptive-portrait", "landscape-4-3", "landscape-16-9", "portrait-3-4", "portrait-9-16", "square", "long"] as ShareFormat[]).map((item) => (
              <button className={format === item ? "is-active" : ""} aria-pressed={format === item} key={item} type="button" onClick={() => setFormat(item)}>
                {formatLabel(item)}
              </button>
            ))}
          </div>
        </section>

        <details className="share-workbench-details" open={experience !== "v3" ? true : undefined}>
        <summary>选片与排序 <small>{selectedRecords.length} 场</small></summary>
        <section className="share-control-group">
          <strong>演出类型 <small>可多选</small></strong>
          <div className="share-category-control">
            <button className={!categories.size ? "is-active" : ""} type="button" onClick={() => setCategories(new Set<EventCategory>())}>全部 <i>{eligibleRecords.length}</i></button>
            {categoryOptions.map((category) => (
              <button className={categories.has(category) ? "is-active" : ""} key={category} type="button" disabled={!categoryCounts.get(category)} onClick={() => toggleCategory(category)}>
                {categoryLabels[category]} <i>{categoryCounts.get(category) || 0}</i>
              </button>
            ))}
          </div>
        </section>

        <div className="share-control-compact-grid">
        <section className="share-control-group">
          <strong>排序方式</strong>
          <button className="share-sort-button" type="button" onClick={() => setSortMode((current) => current === "date-desc" ? "date-asc" : "date-desc")}>
            <ArrowDownWideNarrow />
            <span><b>按时间 · {sortMode === "date-desc" ? "最新在前" : "最早在前"}</b><small>点击切换顺序</small></span>
          </button>
        </section>

        <section className="share-control-group">
          <strong>选择范围</strong>
          <div className="share-scope-control">
            {(["all", "range", "manual"] as ScopeMode[]).map((item) => (
              <button className={scope === item ? "is-active" : ""} key={item} type="button" onClick={() => setScope(item)}>
                {item === "all" ? "全部记录" : item === "range" ? "按时间" : "逐场选择"}
              </button>
            ))}
          </div>
        </section>
        </div>

        {scope === "range" && (
          <section className="share-range-control">
            <div><label>开始日期<input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label><label>结束日期<input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label></div>
            <div className="share-year-chips">{years.map((year) => <button type="button" key={year} onClick={() => selectYear(year)}>{year}</button>)}</div>
          </section>
        )}

        {scope === "manual" && (
          <section className="share-selection-browser">
            <label><Search /><input value={selectionQuery} onChange={(event) => setSelectionQuery(event.target.value)} placeholder="搜索标题、城市、场馆或日期" /></label>
            <div className="share-selection-actions">
              <button type="button" onClick={() => setSelectedIds(new Set(visibleSelectionRecords.map((record) => record.id)))}>选择当前结果</button>
              <button type="button" onClick={() => setSelectedIds(new Set<string>())}>清空</button>
            </div>
            <div className="share-selection-grid">
              {visibleSelectionRecords.map((record) => (
                <button className={selectedIds.has(record.id) ? "is-selected" : ""} type="button" key={record.id} onClick={() => toggleRecord(record.id)}>
                  <SharePoster record={record} />
                  <span><b>{record.title}</b><small>{record.date} · {record.city || categoryLabels[record.category]}</small></span>
                  <i>{selectedIds.has(record.id) ? "✓" : ""}</i>
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="share-control-compact-grid">
        <section className="share-control-group">
          <strong>最多使用</strong>
          <div className="share-count-control">
            {([12, 20, 30, "all"] as ItemLimit[]).map((count) => (
              <button className={itemLimit === count ? "is-active" : ""} key={count} type="button" onClick={() => setItemLimit(count)}>{count === "all" ? "全部" : `${count} 张`}</button>
            ))}
          </div>
        </section>

        </div>
        </details>

        <details className="share-workbench-details" open={experience !== "v3" ? true : undefined}>
        <summary>配色与显示</summary>
        {experience !== "v3" && (
        <section className="share-control-group">
          <strong>分享布局</strong>
          <div className="share-layout-control">
            {layoutOptions.map((item) => (
              <button className={layout === item.value ? "is-active" : ""} key={item.value} type="button" onClick={() => setLayout(item.value)}>
                {item.icon}<span><b>{item.label}</b><small>{item.description}</small></span>
              </button>
            ))}
          </div>
        </section>
        )}

        <section className="share-control-group">
          <strong><Palette />主题风格</strong>
          <div className="share-palette-control">
            {paletteOptions.map((item) => (
              <button className={palette === item.value ? "is-active" : ""} data-palette={item.value} key={item.value} type="button" onClick={() => setPalette(item.value)}><i /><span>{item.label}</span></button>
            ))}
          </div>
        </section>

        <section className="share-switches">
          {experience==="v3" && <label className="share-v3-allow-missing"><input type="checkbox"
            checked={allowMissingPosters} onChange={event=>setAllowMissingPosters(event.target.checked)}/>
            <span><b>允许海报占位色块</b></span></label>}
          {layout==="tickets" ? <p className="share-ticket-fixed-note">票根固定显示日期、标题、城市及艺人</p> : ([
            ["title","海报标题"],["date","演出日期"],["city","城市"],["artists","艺人"]
          ] as const).map(([key,label]) => (
            <label key={key}><input type="checkbox" checked={showDetails[key]} onChange={(event) => setShowDetails(current => ({...current,[key]:event.target.checked}))} /><span><b>{label}</b></span></label>
          ))}
          {initialHeadline&&<label><input type="checkbox" checked={showPrivateTicketInfo} onChange={event=>setShowPrivateTicketInfo(event.target.checked)}/><span><b>在分享图中显示座位和票价</b></span></label>}
          <label><input type="checkbox" checked={showBrand} onChange={(event) => setShowBrand(event.target.checked)} /><span><b>品牌标识</b></span></label>
          <label><input type="checkbox" checked={showStats} onChange={(event) => setShowStats(event.target.checked)} /><span><b>城市数与已看场次</b></span></label>
        </section>
        </details>

        {error && experience !== "v3" && <p className="share-export-error" role="alert">{error}</p>}
        {experience !== "v3" && <button className="share-export-button" type="button" disabled={saving || preparing || !selectedRecords.length} onClick={() => void savePng()}>
          <Download />{preparing ? "正在准备海报…" : saving ? "正在生成…" : saved ? "已保存到下载目录" : `保存 ${selectedRecords.length} 项档案的 PNG`}
        </button>}
      </aside>

      <main ref={previewAreaRef} className={`share-preview-area ${format === "long" ? "is-long" : "is-fixed"}`} onMouseDown={(event) => event.stopPropagation()}>
        <div className="share-preview-toolbar" aria-label="预览缩放">
          <button type="button" className={manualScale === null ? "is-active" : ""} onClick={() => setManualScale(null)}><Maximize2 />适应窗口</button>
          <button type="button" aria-label="缩小预览" onClick={() => nudgeScale(-0.08)}><Minus /></button>
          <strong>{Math.round(effectiveScale * 100)}%</strong>
          <button type="button" aria-label="放大预览" onClick={() => nudgeScale(0.08)}><Plus /></button>
        </div>
        {error && experience==="v3" && <p className="share-export-error" role="alert">{error}</p>}
        <div className="share-preview-viewport" style={viewportStyle}>
          <article className={`share-preview share-preview-${format} share-layout-${layout}`} style={previewStyle}>
            <span className="share-preview-aura" aria-hidden="true" />
            <header>
              <div><h1>{shareHeadline}</h1>{headline.trim() ? <p>{shareSummary}</p> : null}</div>
              {showBrand ? <span className="share-preview-brand"><BrandMark size={shareBrandSize(spec)}/><b>Live Memory</b></span> : null}
            </header>
            {preparing
              ? <div className="share-preview-preparing"><span>正在从统一图片缓存准备海报…</span></div>
              : <SharePreviewLayout records={selectedRecords} layout={layout} spec={spec} showDetails={showDetails} mapSettings={mapSettings} onOpenMapSettings={onOpenMapSettings} />}
            {showStats ? <footer><strong>{cities} 城市 · {watched} 已看</strong></footer> : null}
            {layout !== "cities" && <canvas ref={exactPreviewRef} className={`share-exact-preview${!preparing && renderedPreviewOptions===previewOptions ? " is-ready" : ""}`} aria-hidden="true" />}
          </article>
        </div>
      </main>
    </section>
  );
}

function SharePreviewLayout({
  records,
  layout,
  spec,
  showDetails,
  mapSettings,
  onOpenMapSettings,
}: {
  records: EventRecord[];
  layout: ShareLayout;
  spec: CanvasSpec;
  showDetails: PosterDetails;
  mapSettings: MapConfig;
  onOpenMapSettings: () => void;
}) {
  const area = contentArea(spec);
  if (!records.length) return <div className="share-preview-empty">请选择至少一张海报</div>;

  if (layout === "tickets") {
    const slots = buildTicketSlots(records, area, spec);
    return (
      <div className="share-layout-canvas share-layout-canvas-tickets share-ticket-grid" style={rectStyle(area)}>
        {slots.map((slot) => <ShareTicketCard key={slot.record.id} slot={slot} origin={area} />)}
      </div>
    );
  }

  if (layout === "timeline") {
    const bands = buildTimelineBands(records, area, spec);
    return (
      <div className="share-layout-canvas" style={rectStyle(area)}>
        {bands.map((band) => (
          <section className="share-timeline-band" key={band.label} style={localRectStyle(band.rect, area)}>
            <header><b>{band.label}</b><span>{band.count} 场</span></header>
            {band.slots.map((slot) => <PosterFigure key={slot.record.id} slot={slot} origin={band.rect} showDetails={showDetails} />)}
          </section>
        ))}
      </div>
    );
  }

  if (layout === "cities") {
    const model = buildCityModel(records, area, spec);
    return (
      <div className="share-layout-canvas share-layout-canvas-cities" style={rectStyle(area)}>
        <ShareAmapMap records={records} mapSettings={mapSettings} rect={model.mapRect} origin={area} onOpenMapSettings={onOpenMapSettings} />
        <section className="share-city-poster-field" style={localRectStyle(model.listRect, area)}>
          <header className="share-city-summary">
            <strong>城市现场</strong>
            <div>{model.chips.map((chip) => <span key={chip.label}><b>{chip.label}</b><small>{chip.count}</small></span>)}</div>
          </header>
          <div className="share-city-poster-grid" style={localRectStyle(model.posterRect, model.listRect)}>
            {model.slots.map((slot) => <PosterFigure key={slot.record.id} slot={slot} origin={model.posterRect} showDetails={showDetails} />)}
          </div>
        </section>
      </div>
    );
  }

  const slots = layout === "magazine" ? buildMagazineSlots(records, area, spec) : buildWallFillSlots(records, area, spec);
  return (
    <div className={`share-layout-canvas share-layout-canvas-${layout}`} style={rectStyle(area)}>
      {slots.map((slot) => <PosterFigure key={slot.record.id} slot={slot} origin={area} showDetails={showDetails} />)}
    </div>
  );
}


function buildTicketSlots(records: EventRecord[], area: Rect, spec: CanvasSpec): PosterSlot[] {
  if (!records.length) return [];
  const scale = spec.width / 1600;
  const gap = clamp(14 * scale, 10, 24);
  const targetAspect = isLandscapeFormat(spec.format) ? 2.05 : 1.72;
  const rects = buildBalancedRowRects(
    records.length,
    area,
    gap,
    targetAspect,
    isLandscapeFormat(spec.format) ? Math.min(records.length, 7) : Math.min(records.length, 12),
    138 * scale,
    1.55,
  );
  return records.map((record, index) => ({ record, rect: rects[index] }));
}

function ShareTicketCard({ slot, origin }: { slot: PosterSlot; origin: Rect }) {
  const media = primaryMedia(slot.record);
  const src = useCachedMediaSrc(media);
  const ticketPad = clamp(slot.rect.height * 0.065, 10, 22);
  const posterHeight = Math.max(1, slot.rect.height - ticketPad * 2);
  const posterWidth = Math.min(slot.rect.width * 0.46, posterHeight * recordPosterRatio(slot.record));
  const style = {
    ...localRectStyle(slot.rect, origin),
    "--ticket-a": slot.record.colors[0] || "#172229",
    "--ticket-b": slot.record.colors[1] || "#47645d",
    "--ticket-poster-width": `${Math.max(64, posterWidth)}px`,
    "--ticket-pad": `${ticketPad}px`,
    "--ticket-title-size": `${clamp(slot.rect.height * 0.105, 18, 34)}px`,
    "--ticket-artist-size": `${clamp(slot.rect.height * 0.06, 12, 20)}px`,
    "--ticket-meta-size": `${clamp(slot.rect.height * 0.052, 11, 18)}px`,
  } as CSSProperties;
  return (
    <article className="share-ticket-card" style={style}>
      <span className="share-ticket-backdrop" aria-hidden="true">{src ? <img src={src} alt="" decoding="async" /> : null}</span>
      <span className="share-ticket-tint" aria-hidden="true" />
      <div className="share-ticket-poster"><SharePoster record={slot.record} preserveFull matteOnly /></div>
      <section>
        <span>{slot.record.date} · {slot.record.city || categoryLabels[slot.record.category]}</span>
        <h3>{slot.record.title}</h3>
        <p>{slot.record.artists.join(" / ") || "艺人待补"}</p>
        <dl>
          <dt>VENUE</dt><dd>{slot.record.venue || "场馆待补"}</dd>
          <dt>SEAT</dt><dd>{slot.record.seat || "座位待补"}</dd>
          <dt>PRICE</dt><dd>{slot.record.price ? `¥${slot.record.price}` : slot.record.publicPriceRange || "票价待补"}</dd>
        </dl>
      </section>
    </article>
  );
}

function posterDetailsLines(record: EventRecord, showDetails: PosterDetails) {
  const lines: Array<{kind:"meta"|"title"|"artists"; text:string}> = [];
  const meta = [showDetails.date ? record.date : "", showDetails.city ? record.city : ""].filter(Boolean).join(" · ");
  if (meta) lines.push({kind:"meta",text:meta});
  if (showDetails.artists && record.artists.length) lines.push({kind:"artists",text:record.artists.join(" / ")});
  if (showDetails.title && record.title) lines.push({kind:"title",text:record.title});
  return lines;
}

function fittedPosterRect(rect: Rect, ratio: number): Rect {
  const width = Math.min(rect.width, rect.height*ratio);
  const height = width/ratio;
  return {x:rect.x+(rect.width-width)/2,y:rect.y+(rect.height-height)/2,width,height};
}

function posterOverlayMetrics(rect: Rect, lines: ReturnType<typeof posterDetailsLines>) {
  const inset = Math.max(2,rect.width*0.045);
  const maxFont = Math.max(6,Math.min(30,rect.width*0.072,rect.height*0.23/Math.max(1,lines.length)));
  const meta = maxFont*0.78;
  const lineHeight = maxFont*1.19;
  const height = Math.min(rect.height, inset*2 + lines.length*lineHeight + maxFont*0.65);
  return {inset, maxFont, meta, lineHeight, height};
}

function PosterFigure({ slot, origin, showDetails }: { slot: PosterSlot; origin: Rect; showDetails: PosterDetails }) {
  const [decodedRatio,setDecodedRatio] = useState<number>();
  const actual = fittedPosterRect(slot.rect, decodedRatio ?? recordPosterRatio(slot.record));
  const lines = posterDetailsLines(slot.record,showDetails);
  const metrics = posterOverlayMetrics(actual,lines);
  return (
    <figure
      className={`share-layout-poster is-${slot.emphasis || "normal"} is-poster-preserved${slot.editorial ? " is-editorial" : ""}`}
      style={localRectStyle(slot.rect, origin)}
    >
      <SharePoster record={slot.record} preserveFull matteOnly onImageRatio={setDecodedRatio} />
      {lines.length ? <figcaption style={{
        ...localRectStyle({x:actual.x,y:actual.y+actual.height-metrics.height,width:actual.width,height:metrics.height},slot.rect),
        "--share-caption-date-size":`${metrics.meta}px`,
        "--share-caption-title-size":`${metrics.maxFont}px`,
        "--share-caption-inset":`${metrics.inset}px`,
        "--share-caption-line":`${metrics.lineHeight}px`,
      } as CSSProperties}>
        {lines.map(line => <span key={line.kind} className={`share-detail-${line.kind}`}>{line.text}</span>)}
      </figcaption> : null}
    </figure>
  );
}

function SharePoster({ record, preserveFull = false, matteOnly = false, onImageRatio }: { record: EventRecord; preserveFull?: boolean; matteOnly?:boolean; onImageRatio?:(ratio:number)=>void }) {
  const media = primaryMedia(record);
  const src = useCachedMediaSrc(media);
  const style = {
    "--poster-a": record.colors[0],
    "--poster-b": record.colors[1],
    aspectRatio: String(recordPosterRatio(record)),
  } as CSSProperties;
  if (!src) return <span className={`share-poster-frame${preserveFull ? " is-preserved" : ""}`} style={style}><span className="share-poster-fallback">{record.title.slice(0, 4)}</span></span>;
  return <span className={`share-poster-frame${preserveFull ? " is-preserved" : ""}`} style={style}>
    {preserveFull&&!matteOnly ? <img className="share-poster-backdrop" src={src} alt="" aria-hidden="true" decoding="async" /> : null}
    <img className="share-poster-foreground" src={src} alt={record.title} decoding="async" onLoad={event=>{ const {naturalWidth,naturalHeight}=event.currentTarget; if(naturalWidth&&naturalHeight)onImageRatio?.(naturalWidth/naturalHeight); }} />
  </span>;
}

function recordPosterRatio(record: EventRecord) {
  const media = primaryMedia(record);
  if (!media?.width || !media.height) return 0.8;
  const ratio = media.width / media.height;
  return Number.isFinite(ratio) && ratio > 0 ? clamp(ratio, 0.12, 8) : 0.8;
}

function contentArea(spec: CanvasSpec): Rect {
  return {
    x: spec.padding,
    y: spec.padding + spec.headerHeight,
    width: spec.width - spec.padding * 2,
    height: spec.height - spec.padding * 2 - spec.headerHeight - spec.footerHeight,
  };
}

function rectStyle(rect: Rect): CSSProperties {
  return { left: rect.x, top: rect.y, width: rect.width, height: rect.height };
}

function localRectStyle(rect: Rect, origin: Rect): CSSProperties {
  return { left: rect.x - origin.x, top: rect.y - origin.y, width: rect.width, height: rect.height };
}

function buildBalancedRowRects(
  itemCount: number,
  area: Rect,
  gap: number,
  targetAspect: number,
  maxRows: number,
  minHeight = 0,
  minCardAspect = 1.4,
): Rect[] {
  if (!itemCount) return [];
  let bestRows = 1;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let rows = 1; rows <= Math.min(itemCount, maxRows); rows += 1) {
    const rowHeight = (area.height - gap * Math.max(0, rows - 1)) / rows;
    if (rowHeight <= 0) continue;
    const groups = partitionBalanced(itemCount, rows);
    let aspectPenalty = 0;
    let imbalancePenalty = 0;
    for (const [start, end] of groups) {
      const count = Math.max(1, end - start);
      const cardWidth = (area.width - gap * Math.max(0, count - 1)) / count;
      const cardAspect = cardWidth / Math.max(1, rowHeight);
      aspectPenalty += Math.abs(Math.log(Math.max(0.01, cardAspect / targetAspect)));
      if (cardAspect < minCardAspect) aspectPenalty += (minCardAspect - cardAspect) * 2.4;
      imbalancePenalty += Math.abs(count - itemCount / rows) * 0.04;
    }
    const heightPenalty = rowHeight < minHeight ? (minHeight - rowHeight) / Math.max(1, minHeight) * 1.8 : 0;
    const score = aspectPenalty / groups.length + imbalancePenalty + heightPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestRows = rows;
    }
  }

  const groups = partitionBalanced(itemCount, bestRows);
  const rowHeight = (area.height - gap * Math.max(0, bestRows - 1)) / bestRows;
  const rects: Rect[] = [];
  groups.forEach(([start, end], row) => {
    const count = Math.max(1, end - start);
    const cardWidth = (area.width - gap * Math.max(0, count - 1)) / count;
    for (let column = 0; column < count; column += 1) {
      rects.push({
        x: area.x + column * (cardWidth + gap),
        y: area.y + row * (rowHeight + gap),
        width: cardWidth,
        height: rowHeight,
      });
    }
  });
  return rects;
}

function partitionBalanced(itemCount: number, groupCount: number): Array<[number, number]> {
  const base = Math.floor(itemCount / groupCount);
  const remainder = itemCount % groupCount;
  const groups: Array<[number, number]> = [];
  let start = 0;
  for (let index = 0; index < groupCount; index += 1) {
    const count = base + (index < remainder ? 1 : 0);
    groups.push([start, start + count]);
    start += count;
  }
  return groups;
}

function buildFilledGridRects(
  itemCount: number,
  area: Rect,
  gap: number,
  targetAspect: number,
  maxColumns: number,
  minHeight = 0,
): Rect[] {
  if (!itemCount) return [];
  let bestColumns = 1;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let columns = 1; columns <= Math.min(itemCount, maxColumns); columns += 1) {
    const rows = Math.ceil(itemCount / columns);
    const width = (area.width - gap * Math.max(0, columns - 1)) / columns;
    const height = (area.height - gap * Math.max(0, rows - 1)) / rows;
    if (width <= 0 || height <= 0) continue;
    const aspectPenalty = Math.abs(Math.log(Math.max(0.01, width / height / targetAspect)));
    const emptyPenalty = (rows * columns - itemCount) / Math.max(1, itemCount) * 0.09;
    const heightPenalty = height < minHeight ? (minHeight - height) / Math.max(1, minHeight) * 1.8 : 0;
    const score = aspectPenalty + emptyPenalty + heightPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestColumns = columns;
    }
  }

  const rows = Math.ceil(itemCount / bestColumns);
  const rowHeight = (area.height - gap * Math.max(0, rows - 1)) / rows;
  const rects: Rect[] = [];
  for (let row = 0; row < rows; row += 1) {
    const start = row * bestColumns;
    const count = Math.min(bestColumns, itemCount - start);
    const cellWidth = (area.width - gap * Math.max(0, count - 1)) / count;
    for (let column = 0; column < count; column += 1) {
      rects.push({
        x: area.x + column * (cellWidth + gap),
        y: area.y + row * (rowHeight + gap),
        width: cellWidth,
        height: rowHeight,
      });
    }
  }
  return rects;
}

const SHARE_POSTER_MAX_FRAME_ASPECT = 0.86;

function posterLayoutRatio(record: EventRecord) {
  // Concert posters are overwhelmingly portrait artwork. A share slot wider than
  // this starts cropping the title/logo area into a horizontal strip.
  return Math.min(recordPosterRatio(record), SHARE_POSTER_MAX_FRAME_ASPECT);
}

function partitionByAspect(records: EventRecord[], rowCount: number): Array<[number, number]> {
  if (rowCount <= 1) return [[0, records.length]];
  const ratios = records.map(posterLayoutRatio);
  const groups: Array<[number, number]> = [];
  let start = 0;
  for (let row = 0; row < rowCount; row += 1) {
    const remainingRows = rowCount - row;
    const maxEnd = records.length - (remainingRows - 1);
    if (row === rowCount - 1) {
      groups.push([start, records.length]);
      break;
    }
    const remainingRatio = ratios.slice(start).reduce((sum, ratio) => sum + ratio, 0);
    const target = remainingRatio / remainingRows;
    let end = start + 1;
    let sum = ratios[start] || 0.8;
    while (end < maxEnd) {
      const next = ratios[end];
      if (Math.abs(sum - target) <= Math.abs(sum + next - target)) break;
      sum += next;
      end += 1;
    }
    groups.push([start, end]);
    start = end;
  }
  return groups;
}

function fitPosterRowRatios(records: EventRecord[], targetRatioSum: number) {
  // All widths scale uniformly; preserving the original width/height ratio is
  // more important than filling an arbitrary frame with a cropped poster.
  const ratios = records.map(recordPosterRatio);
  const sum = ratios.reduce((a, b) => a + b, 0);
  return ratios.map(ratio => ratio * targetRatioSum / Math.max(0.001, sum));
}

function planPosterRows(records: EventRecord[], area: Rect, gap: number, varied: boolean) {
  let best: {groups: Array<[number, number]>; artHeights: number[]; scale: number; height: number; score: number} | undefined;
  const n = records.length;
  const add = (groups: Array<[number, number]>) => {
    if (!groups.length || groups.some(([a,b]) => b <= a)) return;
    const artHeights = groups.map(([a,b]) =>
      Math.max(1, area.width - gap * (b-a-1)) / records.slice(a,b).reduce((sum,record) => sum + recordPosterRatio(record),0));
    const natural = artHeights.reduce((a,b)=>a+b,0);
    const verticalGap = gap * (groups.length - 1);
    if (verticalGap >= area.height) return;
    const scale = Math.min(1, (area.height - verticalGap) / Math.max(1,natural));
    const height = natural * scale + verticalGap;
    const coverage = scale * (height / area.height);
    const variation = Math.max(...artHeights) / Math.max(1,Math.min(...artHeights));
    const smallest = Math.min(...artHeights)*scale;
    const sizePenalty = smallest < 48 ? (48-smallest)/48*0.15 : 0;
    // Modest size contrast for editorial layouts, not a single huge picture
    // at the expense of all others. Retain the chronological order of wall.
    const diversity = varied && n > 2 ? Math.abs(Math.log(variation / 1.65))*0.11 : Math.max(0,Math.log(variation/1.8))*0.045;
    const score = 1-coverage + diversity + sizePenalty;
    if (!best || score < best.score) best = {groups, artHeights, scale, height, score};
  };
  const maxRows = Math.min(n, 26, Math.max(1, Math.floor(area.height / 45)));
  for(let rows=1; rows<=maxRows; rows++){
    add(partitionByAspect(records,rows));
    add(partitionBalanced(n,rows));
    if(rows===1)continue;
    const ideal = n/rows;
    // Try a featured opening (or ending) row, and a second varied row.
    const min = Math.max(1,Math.floor(ideal)-3);
    const max = Math.min(n-rows+1,Math.ceil(ideal)+3);
    for(let first=min;first<=max;first++){
      const rest = partitionByAspect(records.slice(first),rows-1).map(([a,b])=>[a+first,b+first] as [number,number]);
      add([[0,first],...rest]);
      const tail = partitionByAspect(records.slice(0,n-first),rows-1);
      add([...tail,[n-first,n]]);
      if(rows>2 && n<=32){
        for(let second=Math.max(1,Math.floor(ideal)-2);second<=Math.min(n-first-rows+2,Math.ceil(ideal)+2);second++){
          const remaining = partitionByAspect(records.slice(first+second),rows-2).map(([a,b])=>[a+first+second,b+first+second] as [number,number]);
          add([[0,first],[first,first+second],...remaining]);
        }
      }
    }
  }
  return best;
}

function buildWallFillSlots(records: EventRecord[], area: Rect, spec: CanvasSpec, varied = false): PosterSlot[] {
  if (!records.length || area.width <= 0 || area.height <= 0) return [];
  const gap = clamp(11 * spec.width / 1600, 7, 18);
  const plan = planPosterRows(records,area,gap,varied);
  if(!plan)return [];
  const slots: PosterSlot[] = [];
  // Center any unavoidable residual margin symmetrically on fixed-aspect art.
  let y = area.y + Math.max(0,(area.height-plan.height)/2);
  const maxArt = Math.max(...plan.artHeights);
  plan.groups.forEach(([start,end],row)=>{
    const rowRecords=records.slice(start,end);
    const art = plan.artHeights[row]*plan.scale;
    const width = (area.width-gap*(rowRecords.length-1))*plan.scale;
    const ratios = fitPosterRowRatios(rowRecords,width/Math.max(1,art));
    const used = ratios.reduce((sum,ratio)=>sum+ratio*art,0)+gap*(rowRecords.length-1);
    let x=area.x+Math.max(0,(area.width-used)/2);
    rowRecords.forEach((record,index)=>{
      const posterWidth=ratios[index]*art;
      const emphasis = !varied ? "normal" : plan.artHeights[row] >= maxArt*0.96 && index===0 ? "hero" : plan.artHeights[row]>=maxArt*0.7 ? "feature" : "normal";
      slots.push({record,rect:{x,y,width:posterWidth,height:art},emphasis,editorial:true});
      x+=posterWidth+gap;
    });
    y+=art+gap;
  });
  return slots;
}

function magazineArtistKey(record: EventRecord) {
  return record.artists.map((artist) => artist.trim().toLowerCase()).find(Boolean) || `__record__${record.id}`;
}

function orderMagazineRecords(records: EventRecord[]) {
  const latest = records.slice().sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));
  const latestByArtist = new Map<string, EventRecord>();
  for (const record of latest) {
    const key = magazineArtistKey(record);
    if (!latestByArtist.has(key)) latestByArtist.set(key, record);
  }
  const featured = Array.from(latestByArtist.values());
  const featuredIds = new Set(featured.map((record) => record.id));
  return {
    ordered: [...featured, ...records.filter((record) => !featuredIds.has(record.id))],
    featuredIds,
  };
}

function buildMagazineSlots(records: EventRecord[], area: Rect, spec: CanvasSpec): PosterSlot[] {
  if (!records.length) return [];
  const gap = clamp(12 * (spec.width / 1600), 8, 20);
  if(records.length===5){
    return fivePosterGeometry(area,gap,records.map(recordPosterRatio)).map((rect,index)=>({
      record:records[index],rect,emphasis:index===0?"hero":"normal",editorial:true}));
  }
  // Keep the chosen records and use varied, original-ratio rows. The existing
  // featured-by-artist selection remains available in the explicit five-poster preset.
  const varied=buildWallFillSlots(records,area,spec,true);
  if(varied.length===records.length) return varied;
  const {ordered,featuredIds}=orderMagazineRecords(records);
  const fallback=assignMagazineRectsByAspect(ordered,buildWeightedMosaic(ordered.map(record=>featuredIds.has(record.id)?1.6:1),area,gap),featuredIds);
  return ordered.map((record,index)=>({record,rect:fallback[index],emphasis:index===0?"hero":index<3?"feature":"normal",editorial:true}));
}

function assignMagazineRectsByAspect(records: EventRecord[], rects: Rect[], featuredIds: Set<string>) {
  const byArea = rects
    .map((rect, index) => ({ rect, index, area: rect.width * rect.height }))
    .sort((a, b) => b.area - a.area);
  const featuredRecords = records.filter((record) => featuredIds.has(record.id));
  const regularRecords = records.filter((record) => !featuredIds.has(record.id));
  const featuredPool = byArea.slice(0, featuredRecords.length);
  const regularPool = byArea.slice(featuredRecords.length);
  const assignments = new Map<string, Rect>();

  function assignGroup(group: EventRecord[], pool: typeof byArea, feature: boolean) {
    const remaining = pool.slice();
    for (let recordIndex = 0; recordIndex < group.length; recordIndex += 1) {
      const record = group[recordIndex];
      const posterRatio = recordPosterRatio(record);
      const maxArea = Math.max(1, ...remaining.map((item) => item.area));
      let bestIndex = 0;
      let bestScore = Number.POSITIVE_INFINITY;
      remaining.forEach((item, index) => {
        const rectRatio = item.rect.width / Math.max(1, item.rect.height);
        const ratioPenalty = Math.abs(Math.log(Math.max(0.01, rectRatio / posterRatio)));
        const areaPenalty = 1 - item.area / maxArea;
        const sizeWeight = feature ? (recordIndex === 0 ? 0.9 : 0.24) : 0.04;
        const score = ratioPenalty + areaPenalty * sizeWeight;
        if (score < bestScore) {
          bestScore = score;
          bestIndex = index;
        }
      });
      const [chosen] = remaining.splice(bestIndex, 1);
      if (chosen) assignments.set(record.id, chosen.rect);
    }
  }

  assignGroup(featuredRecords, featuredPool, true);
  assignGroup(regularRecords, regularPool, false);
  return records.map((record, index) => assignments.get(record.id) || rects[index]);
}

function buildWeightedMosaic(weights: number[], area: Rect, gap: number): Rect[] {
  const output = new Array<Rect>(weights.length);
  const entries = weights.map((weight, index) => ({ weight: Math.max(0.1, weight), index }));

  function split(items: typeof entries, rect: Rect, depth: number) {
    if (!items.length) return;
    if (items.length === 1) {
      output[items[0].index] = rect;
      return;
    }
    const total = items.reduce((sum, item) => sum + item.weight, 0);
    let running = 0;
    let splitAt = 1;
    let best = Number.POSITIVE_INFINITY;
    for (let index = 1; index < items.length; index += 1) {
      running += items[index - 1].weight;
      const delta = Math.abs(total / 2 - running);
      if (delta < best) {
        best = delta;
        splitAt = index;
      }
    }
    const first = items.slice(0, splitAt);
    const second = items.slice(splitAt);
    const firstWeight = first.reduce((sum, item) => sum + item.weight, 0);
    const horizontal = rect.width >= rect.height * (depth % 2 ? 0.9 : 1.08);
    if (horizontal) {
      const usable = Math.max(1, rect.width - gap);
      const firstWidth = usable * firstWeight / total;
      split(first, { x: rect.x, y: rect.y, width: firstWidth, height: rect.height }, depth + 1);
      split(second, { x: rect.x + firstWidth + gap, y: rect.y, width: usable - firstWidth, height: rect.height }, depth + 1);
    } else {
      const usable = Math.max(1, rect.height - gap);
      const firstHeight = usable * firstWeight / total;
      split(first, { x: rect.x, y: rect.y, width: rect.width, height: firstHeight }, depth + 1);
      split(second, { x: rect.x, y: rect.y + firstHeight + gap, width: rect.width, height: usable - firstHeight }, depth + 1);
    }
  }

  split(entries, area, 0);
  return output;
}

function buildTimelineBands(records: EventRecord[], area: Rect, spec: CanvasSpec): TimelineBand[] {
  const groups = groupByYear(records);
  if (!groups.length) return [];
  const scale = spec.width / 1600;
  const gap = clamp(14 * scale, 9, 22);
  const rects = buildFilledGridRects(
    groups.length,
    area,
    gap,
    spec.format === "long" ? 0.86 : isLandscapeFormat(spec.format) ? 2.15 : 1.05,
    spec.format === "long" ? 1 : isLandscapeFormat(spec.format) ? 3 : 2,
    240 * scale,
  );
  return groups.map((group, index) => {
    const rect = rects[index];
    const inset = clamp(14 * scale, 10, 24);
    const headerHeight = clamp(rect.height * 0.2, 58 * scale, 110 * scale);
    const posterArea = {
      x: rect.x + inset,
      y: rect.y + headerHeight,
      width: rect.width - inset * 2,
      height: Math.max(1, rect.height - headerHeight - inset),
    };
    return {
      label: group.label,
      count: group.records.length,
      rect,
      headerHeight,
      slots: buildWallFillSlots(group.records, posterArea, spec),
    };
  });
}

function buildCityModel(records: EventRecord[], area: Rect, spec: CanvasSpec) {
  const scale = spec.width / 1600;
  const gap = clamp(18 * scale, 12, 28);
  const mapRatio = isLandscapeFormat(spec.format) ? 0.43 : 0.39;
  const mapWidth = area.width * mapRatio;
  const mapRect = { x: area.x, y: area.y, width: mapWidth, height: area.height };
  const listRect = {
    x: area.x + mapWidth + gap,
    y: area.y,
    width: area.width - mapWidth - gap,
    height: area.height,
  };
  const chipHeight = clamp(listRect.height * 0.13, 78 * scale, 150 * scale);
  const posterRect = {
    x: listRect.x,
    y: listRect.y + chipHeight,
    width: listRect.width,
    height: Math.max(1, listRect.height - chipHeight),
  };
  const chips: CityChip[] = groupByCity(records).map((group) => ({ label: group.label, count: group.records.length }));
  return {
    mapRect,
    listRect,
    posterRect,
    chips,
    slots: buildWallFillSlots(records, posterRect, spec),
  };
}

function ShareAmapMap({
  records,
  mapSettings,
  rect,
  origin,
  onOpenMapSettings,
}: {
  records: EventRecord[];
  mapSettings: MapConfig;
  rect: Rect;
  origin: Rect;
  onOpenMapSettings: () => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const cities = useMemo(() => collectShareCities(records), [records]);
  const citiesRef = useRef(cities);
  citiesRef.current = cities;
  const [state, setState] = useState<"idle" | "loading" | "ready" | "empty" | "unmatched" | "unavailable" | "error">("idle");
  const [resolvedCount, setResolvedCount] = useState(0);
  const [unresolved, setUnresolved] = useState({ unmatched:0, unavailable:0 });
  const cityFingerprint = useMemo(() => shareCityFingerprint(cities), [cities]);
  const viewportFingerprint = `${Math.round(rect.width)}x${Math.round(rect.height)}`;

  useEffect(() => {
    if (!mapSettings.amapKey.trim()) {
      setState("idle");
      setResolvedCount(0);
      return;
    }
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    const controller = new AbortController();
    let map: ReturnType<typeof createAmapInstance> | null = null;
    setState("loading");
    setResolvedCount(0);
    setUnresolved({ unmatched:0, unavailable:0 });

    void loadAmap({ key: mapSettings.amapKey, securityCode: mapSettings.amapSecurityCode })
      .then(async (AMap) => {
        if (disposed || !hostRef.current) return;
        map = createAmapInstance(AMap, hostRef.current);
        const { known, pending } = shareCityPlan(AMap, citiesRef.current);
        const appendMarkers = (points: ShareMapPoint[]) => {
          if (points.length) map?.add?.(points.map((point) => new AMap.Marker({ position: point.position, title: point.title })));
        };
        let route: unknown;
        const drawRoute = (points: ShareMapPoint[]) => {
          if (!AMap.Polyline || !map || points.length < 2) return;
          if (route) {
            if (!map.remove) return;
            map.remove(route);
          }
          route = new AMap.Polyline({
            path: points.slice().sort((a, b) => a.date.localeCompare(b.date)).map((point) => point.position),
            strokeColor: "#0b8f78",
            strokeOpacity: 0.78,
            strokeWeight: 5,
            lineJoin: "round",
            lineCap: "round",
          });
          map.add?.(route);
        };
        appendMarkers(known);
        drawRoute(known);
        if (known.length) {
          setResolvedCount(known.length);
          setState("ready");
        }
        const remote = await resolveUnknownShareCities(AMap, pending, controller.signal);
        if (disposed || !map) return;
        appendMarkers(remote.points);
        const points = [...known, ...remote.points];
        if (remote.points.length) drawRoute(points);
        setResolvedCount(points.length);
        setUnresolved({ unmatched:remote.unmatched, unavailable:remote.unavailable });
        setState(points.length ? "ready" : remote.unavailable ? "unavailable" : remote.unmatched ? "unmatched" : "empty");
      })
      .catch(() => {
        if (!disposed) setState("error");
      });

    return () => {
      disposed = true;
      controller.abort();
      map?.destroy();
    };
  }, [
    cityFingerprint,
    mapSettings.amapKey,
    mapSettings.amapSecurityCode,
    viewportFingerprint,
  ]);

  const configured = Boolean(mapSettings.amapKey.trim());
  return (
    <section className="share-amap-panel" style={localRectStyle(rect, origin)}>
      <div className="share-amap-map" ref={hostRef} aria-label="高德地图城市足迹" />
      <header><b>全国城市足迹</b><span>{resolvedCount ? [
        `${resolvedCount} 个城市`,
        unresolved.unmatched ? `${unresolved.unmatched} 个未匹配` : "",
        unresolved.unavailable ? `${unresolved.unavailable} 个暂未定位` : "",
      ].filter(Boolean).join(" · ") : "高德地图"}</span></header>
      {!configured ? <div className="share-amap-state"><b>需要高德地图</b><span>这里直接复用个人内容中已保存的高德 Web JS API Key。</span><button type="button" onClick={onOpenMapSettings}>去配置高德地图</button></div> : null}
      {configured && state === "loading" ? <div className="share-amap-state"><b>正在定位城市…</b></div> : null}
      {configured && state === "empty" ? <div className="share-amap-state"><b>暂无可定位城市</b><span>请先为演出记录补充城市名称。</span></div> : null}
      {configured && state === "unmatched" ? <div className="share-amap-state"><b>未匹配到这些城市</b><span>检查演出档案中的城市名称。</span></div> : null}
      {configured && state === "unavailable" ? <div className="share-amap-state"><b>城市定位服务暂不可用</b><span>底图已加载，在线位置查询未能完成。</span></div> : null}
      {configured && state === "error" ? <div className="share-amap-state"><b>高德地图加载失败</b><span>请检查 Key、安全密钥与域名白名单。</span></div> : null}
    </section>
  );
}

const SHARE_CHINA_MAP_CENTER: [number, number] = [104.3, 35.85];
const SHARE_CHINA_BOUNDS = {
  west: 73.4,
  east: 135.2,
  south: 18.1,
  north: 53.6,
} as const;

function mercatorY(latitude: number) {
  const clamped = clamp(latitude, -85.05112878, 85.05112878);
  const radians = clamped * Math.PI / 180;
  return (1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2;
}

function chinaViewportZoom(host: HTMLElement) {
  const width = Math.max(1, host.clientWidth);
  const height = Math.max(1, host.clientHeight);
  const padding = Math.min(52, Math.max(20, Math.min(width, height) * 0.06));
  const usableWidth = Math.max(1, width - padding * 2);
  const usableHeight = Math.max(1, height - padding * 2);
  const xSpan = (SHARE_CHINA_BOUNDS.east - SHARE_CHINA_BOUNDS.west) / 360;
  const ySpan = Math.abs(mercatorY(SHARE_CHINA_BOUNDS.north) - mercatorY(SHARE_CHINA_BOUNDS.south));
  const zoomX = Math.log2(usableWidth / (256 * xSpan));
  const zoomY = Math.log2(usableHeight / (256 * ySpan));
  return clamp(Math.min(zoomX, zoomY), 2.4, 4.8);
}

function createAmapInstance(AMap: AMapNamespace, host: HTMLElement) {
  return new AMap.Map(host, {
    resizeEnable: false,
    viewMode: "2D",
    center: SHARE_CHINA_MAP_CENTER,
    zoom: chinaViewportZoom(host),
    mapStyle: "amap://styles/whitesmoke",
    zoomEnable: false,
    dragEnable: false,
    scrollWheel: false,
    doubleClickZoom: false,
    keyboardEnable: false,
    touchZoom: false,
    rotateEnable: false,
    pitchEnable: false,
  });
}

function captureShareAmapSurface() {
  const host = document.querySelector<HTMLElement>(".share-amap-map");
  if (!host) return null;
  const hostRect = host.getBoundingClientRect();
  const layers = Array.from(host.querySelectorAll<HTMLCanvasElement>("canvas")).filter((canvas) => canvas.width > 0 && canvas.height > 0);
  if (!layers.length || hostRect.width <= 0 || hostRect.height <= 0) return null;
  const density = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const snapshot = document.createElement("canvas");
  snapshot.width = Math.max(1, Math.round(hostRect.width * density));
  snapshot.height = Math.max(1, Math.round(hostRect.height * density));
  const context = snapshot.getContext("2d");
  if (!context) return null;
  try {
    for (const layer of layers) {
      const rect = layer.getBoundingClientRect();
      context.drawImage(
        layer,
        (rect.left - hostRect.left) * density,
        (rect.top - hostRect.top) * density,
        rect.width * density,
        rect.height * density,
      );
    }
    const markerElements = Array.from(host.querySelectorAll<HTMLElement>(".amap-marker"));
    for (const marker of markerElements) {
      const rect = marker.getBoundingClientRect();
      const x = (rect.left + rect.width / 2 - hostRect.left) * density;
      const y = (rect.top + rect.height / 2 - hostRect.top) * density;
      context.beginPath();
      context.arc(x, y, 7 * density, 0, Math.PI * 2);
      context.fillStyle = "#0b8f78";
      context.fill();
      context.lineWidth = 3 * density;
      context.strokeStyle = "#ffffff";
      context.stroke();
    }
    context.getImageData(0, 0, 1, 1);
    return snapshot;
  } catch {
    return null;
  }
}

function groupByYear(records: EventRecord[]) {
  const groups = new Map<string, EventRecord[]>();
  records.forEach((record) => {
    const key = record.date.slice(0, 4) || "未定";
    groups.set(key, [...(groups.get(key) || []), record]);
  });
  return Array.from(groups, ([label, groupedRecords]) => ({ label, records: groupedRecords }));
}

function groupByCity(records: EventRecord[]) {
  const groups = new Map<string, EventRecord[]>();
  records.forEach((record) => {
    const key = record.city || "城市待补";
    groups.set(key, [...(groups.get(key) || []), record]);
  });
  return Array.from(groups, ([label, groupedRecords]) => ({ label, records: groupedRecords }));
}

function formatPeriod(records: EventRecord[]) {
  if (!records.length) return "尚未选择";
  const dates = records.map((record) => record.date).filter(Boolean).sort();
  const first = dates[0];
  const last = dates[dates.length - 1] || first;
  if (first.slice(0, 4) === last.slice(0, 4)) return first.slice(0, 4);
  return `${first.slice(0, 4)}—${last.slice(0, 4)}`;
}


function formatShareSummary(records: EventRecord[]) {
  return records.length ? `${formatPeriod(records)} · ${records.length} 场演出` : "尚未选择演出";
}

function formatLabel(format: ShareFormat) {
  if (format === "adaptive-landscape") return "智能横版";
  if (format === "adaptive-portrait") return "智能竖版";
  if (format === "landscape-4-3") return "横版 4:3";
  if (format === "landscape-16-9") return "横版 16:9";
  if (format === "portrait-3-4") return "竖版 3:4";
  if (format === "portrait-9-16") return "竖版 9:16";
  if (format === "square") return "方形 1:1";
  return "手机长图";
}

function isAdaptiveFormat(format: ShareFormat) {
  return format === "adaptive-landscape" || format === "adaptive-portrait";
}

function isLandscapeFormat(format: ShareFormat) {
  return format === "landscape-4-3" || format === "landscape-16-9" || format === "adaptive-landscape";
}

function isDarkPalette(palette: SharePalette) {
  return palette === "midnight" || palette === "graphite" || palette === "forest" || palette === "plum";
}

function contentResolutionScale(count: number, layout: ShareLayout) {
  const target = layout === "tickets" ? 14 : layout === "timeline" || layout === "cities" ? 18 : layout === "magazine" ? 22 : 26;
  return clamp(Math.sqrt(Math.max(1, count) / target), 1, 1.5);
}

function shareTitleSize(spec: CanvasSpec) {
  return Math.round(spec.width*0.035);
}
function shareMetaSize(spec: CanvasSpec) {
  return Math.round(spec.width*0.013);
}
function shareBrandSize(spec: CanvasSpec) {
  return Math.round(spec.width*0.036);
}

function compactSpec(format: ShareFormat, width: number, height: number, scale: number, showStats: boolean, customHeadline: boolean): CanvasSpec {
  width = Math.round(width*scale);
  height = Math.round(height*scale);
  const padding = Math.round(width*0.032);
  const title = width*0.035;
  const meta = width*0.013;
  const headerHeight = Math.round(Math.max(title*1.1 + (customHeadline ? meta*1.35 : 0),width*0.036) + padding*0.45);
  const footerHeight = showStats ? Math.round(meta*1.4 + padding*0.35) : 0;
  return {format,width,height,padding,headerHeight,footerHeight};
}

function getAdaptiveCanvasSpec(format: "adaptive-landscape" | "adaptive-portrait", records: EventRecord[], layout: ShareLayout, showStats: boolean, customHeadline: boolean): CanvasSpec {
  const landscape = format === "adaptive-landscape";
  const scale = contentResolutionScale(records.length, layout);
  const spec = compactSpec(format,landscape?1600:1200,landscape?1080:1800,scale,showStats,customHeadline);
  if (records.length && (layout==="wall"||layout==="magazine"&&records.length!==5)) {
    const area = contentArea(spec);
    const gap = clamp(11*spec.width/1600,7,18);
    const plan = planPosterRows(records,area,gap,layout==="magazine");
    if(plan){
      const exact = Math.round(plan.artHeights.reduce((a,b)=>a+b,0)+gap*(plan.groups.length-1)+spec.padding*2+spec.headerHeight+spec.footerHeight);
      // Intelligent formats follow the actual original-ratio arrangement rather
      // than leaving arbitrary empty bands. Retain the selected orientation.
      const valid = landscape ? exact < spec.width : exact > spec.width;
      if(valid && exact <= 12000) return {...spec,height:exact};
    }
  }
  return spec;
}

function getCanvasSpec(format: ShareFormat, count: number, layout: ShareLayout, records: EventRecord[], showStats=true, customHeadline=false): CanvasSpec {
  if (format === "adaptive-landscape" || format === "adaptive-portrait") return getAdaptiveCanvasSpec(format, records, layout, showStats, customHeadline);
  if (format === "long") {
    const width = 1200;
    const groupCount = layout === "timeline" ? groupByYear(records).length : 0;
    const contentHeight = layout === "timeline"
      ? Math.max(1500, count * 135 + groupCount * 95)
      : layout === "tickets"
        ? Math.max(1500, Math.ceil(Math.max(1, count) / 3) * 270)
        : layout === "cities"
          ? Math.max(1600, Math.ceil(Math.max(1, count) / 4) * 255)
          : Math.max(1500, Math.ceil(Math.max(1, count) / 4) * 285);
    const spec=compactSpec(format,width,contentHeight,1,showStats,customHeadline);
    const target={...spec,height:contentHeight+spec.padding*2+spec.headerHeight+spec.footerHeight};
    if(count && (layout==="wall"||layout==="magazine"&&count!==5)){
      const plan=planPosterRows(records,contentArea(target),clamp(11*width/1600,7,18),layout==="magazine");
      if(plan){
        const height=Math.round(plan.artHeights.reduce((a,b)=>a+b,0)+clamp(11*width/1600,7,18)*(plan.groups.length-1)+spec.padding*2+spec.headerHeight+spec.footerHeight);
        if(height>width&&height<=12000)return {...target,height};
      }
    }
    return target;
  }
  const fixed: Record<Exclude<ShareFormat, "adaptive-landscape" | "adaptive-portrait" | "long">, [number, number]> = {
    "landscape-4-3": [1600,1200],"landscape-16-9":[1600,900],
    "portrait-3-4":[1200,1600],"portrait-9-16":[1200,2133],square:[1200,1200],
  };
  const [width,height]=fixed[format];
  return compactSpec(format,width,height,contentResolutionScale(count,layout),showStats,customHeadline);
}

async function renderShareCanvas(options: ExportOptions, signal?: AbortSignal) {
  const spec = getCanvasSpec(options.format, options.records.length, options.layout, options.records, options.showStats, Boolean(options.headline.trim()));
  const canvas = document.createElement("canvas");
  canvas.width = spec.width;
  canvas.height = spec.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable");
  await document.fonts?.ready;
  signal?.throwIfAborted();

  const palette = palettes[options.palette];
  if(options.layout==="magazine"){
    context.fillStyle=palette.background[0];
    context.fillRect(0,0,spec.width,spec.height);
  }else drawBackground(context, spec.width, spec.height, palette);
  drawShareHeader(context, spec, options, palette);
  const area = contentArea(spec);

  if (options.layout === "timeline") await drawTimelineCanvas(context, buildTimelineBands(options.records, area, spec), options, palette, signal);
  else if (options.layout === "cities") await drawCitiesCanvas(context, buildCityModel(options.records, area, spec), options, palette);
  else if (options.layout === "tickets") {
    for (const slot of buildTicketSlots(options.records, area, spec)) {signal?.throwIfAborted(); await drawTicket(context, slot.record, slot.rect, palette);}
  } else {
    const slots = options.layout === "magazine" ? buildMagazineSlots(options.records, area, spec) : buildWallFillSlots(options.records, area, spec);
    for (const slot of slots) {signal?.throwIfAborted(); await drawPoster(context, slot.record, slot.rect, palette, options.showDetails, slot.emphasis,slot.editorial);}
  }

  signal?.throwIfAborted();
  drawShareFooter(context, spec, options, palette);
  return canvas;
}

async function exportSharePng(options: ExportOptions) {
  const canvas=await renderShareCanvas(options);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png", 0.96));
  if (!blob) throw new Error("PNG export failed");
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `现场记-${options.records.length}场-${options.layout}-${new Date().toISOString().slice(0, 10)}.png`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function drawTicket(
  context: CanvasRenderingContext2D,
  record: EventRecord,
  slot: Rect,
  palette: PaletteDefinition,
) {
  context.save();
  roundedPath(context, slot.x, slot.y, slot.width, slot.height, Math.max(12, slot.height * 0.06));
  context.clip();
  const image = await loadMediaImage(primaryMedia(record));
  if (image) {
    context.save();
    context.filter = "blur(20px) saturate(1.15)";
    drawCover(context, image, slot.x - 20, slot.y - 20, slot.width + 40, slot.height + 40, record.colors[0] || palette.surface);
    context.restore();
  } else {
    drawFallback(context, record, slot.x, slot.y, slot.width, slot.height);
  }
  const tint = context.createLinearGradient(slot.x, slot.y, slot.x + slot.width, slot.y + slot.height);
  tint.addColorStop(0, `${record.colors[0] || "#172229"}dc`);
  tint.addColorStop(1, `${record.colors[1] || "#47645d"}b8`);
  context.fillStyle = tint;
  context.fillRect(slot.x, slot.y, slot.width, slot.height);

  const inset = clamp(slot.height * 0.065, 12, 24);
  const posterHeight = Math.max(1, slot.height - inset * 2);
  const posterWidth = Math.min(slot.width * 0.46, posterHeight * recordPosterRatio(record));
  const posterRect = { x: slot.x + inset, y: slot.y + inset, width: posterWidth, height: posterHeight };
  if (image) drawContain(context, image, posterRect.x, posterRect.y, posterRect.width, posterRect.height, 0);
  else drawFallback(context, record, posterRect.x, posterRect.y, posterRect.width, posterRect.height);
  roundedPath(context, posterRect.x, posterRect.y, posterRect.width, posterRect.height, 10);
  context.strokeStyle = "rgba(255,255,255,.42)";
  context.lineWidth = 1.5;
  context.stroke();

  const copyX = posterRect.x + posterRect.width + inset;
  const copyWidth = slot.x + slot.width - copyX - inset;
  context.fillStyle = "rgba(255,255,255,.86)";
  roundedPath(context, copyX - inset * 0.5, slot.y + inset, copyWidth + inset * 0.5, slot.height - inset * 2, 12);
  context.fill();
  const titleSize = clamp(slot.height * 0.105, 18, 36);
  const artistSize = clamp(slot.height * 0.06, 12, 21);
  const metaSize = clamp(slot.height * 0.052, 11, 18);
  context.fillStyle = "#15201f";
  context.font = `900 ${titleSize}px system-ui, sans-serif`;
  const titleLines = wrapTextLines(context, record.title, copyWidth - 8, 2);
  titleLines.forEach((line, index) => context.fillText(line, copyX, slot.y + slot.height * (0.29 + index * 0.115)));
  context.fillStyle = "rgba(21,32,31,.66)";
  context.font = `800 ${artistSize}px system-ui, sans-serif`;
  context.fillText(trimText(context, record.artists.join(" / ") || "艺人待补", copyWidth - 8), copyX, slot.y + slot.height * 0.55);
  context.font = `750 ${metaSize}px system-ui, sans-serif`;
  context.fillText(trimText(context, `${record.date} · ${record.city || "城市待补"} · ${record.venue || "场馆待补"}`, copyWidth - 8), copyX, slot.y + slot.height * 0.70);
  context.fillText(trimText(context, `${record.seat || "座位待补"} · ${record.price ? `¥${record.price}` : record.publicPriceRange || "票价待补"}`, copyWidth - 8), copyX, slot.y + slot.height * 0.84);
  context.restore();

  roundedPath(context, slot.x, slot.y, slot.width, slot.height, Math.max(12, slot.height * 0.06));
  context.strokeStyle = palette.border;
  context.lineWidth = 1.5;
  context.stroke();
}

async function drawTimelineCanvas(context: CanvasRenderingContext2D, bands: TimelineBand[], options: ExportOptions, palette: PaletteDefinition, signal?: AbortSignal) {
  for (const band of bands) {
    roundedPath(context, band.rect.x, band.rect.y, band.rect.width, band.rect.height, 18);
    context.fillStyle = alphaSurface(palette.surface, 0.78);
    context.fill();
    context.strokeStyle = palette.border;
    context.stroke();
    const titleSize = clamp(band.headerHeight * 0.42, 28, 58);
    const metaSize = clamp(titleSize * 0.43, 13, 24);
    context.fillStyle = palette.accent;
    context.fillRect(band.rect.x + 18, band.rect.y + 18, 5, Math.max(24, band.headerHeight - 28));
    context.fillStyle = palette.text;
    context.font = `900 ${titleSize}px system-ui, sans-serif`;
    context.fillText(band.label, band.rect.x + 38, band.rect.y + 18 + titleSize);
    context.fillStyle = palette.muted;
    context.font = `800 ${metaSize}px system-ui, sans-serif`;
    context.fillText(`${band.count} 场现场`, band.rect.x + 42 + context.measureText(band.label).width, band.rect.y + 18 + titleSize);
    for (const slot of band.slots) {signal?.throwIfAborted(); await drawPoster(context, slot.record, slot.rect, palette, options.showDetails,slot.emphasis,slot.editorial);}
  }
}


async function drawCitiesCanvas(
  context: CanvasRenderingContext2D,
  model: ReturnType<typeof buildCityModel>,
  options: ExportOptions,
  palette: PaletteDefinition,
) {
  const map = model.mapRect;
  roundedPath(context, map.x, map.y, map.width, map.height, 22);
  context.save();
  context.clip();
  if (options.mapSnapshot) {
    context.drawImage(options.mapSnapshot, map.x, map.y, map.width, map.height);
  } else {
    context.fillStyle = alphaSurface(palette.surface, 0.9);
    context.fillRect(map.x, map.y, map.width, map.height);
    context.fillStyle = palette.text;
    context.font = `900 ${Math.max(24, Math.round(map.width * 0.05))}px system-ui, sans-serif`;
    context.fillText("高德地图 · AMap", map.x + 28, map.y + 56);
    context.fillStyle = palette.muted;
    context.font = `800 ${Math.max(14, Math.round(map.width * 0.025))}px system-ui, sans-serif`;
    context.fillText("在线预览使用真实高德底图", map.x + 28, map.y + 88);
    context.fillText("当前浏览器未提供可安全导出的地图画布", map.x + 28, map.y + 114);
  }
  const shade = context.createLinearGradient(map.x, map.y, map.x, map.y + map.height * 0.3);
  shade.addColorStop(0, "rgba(0,0,0,.46)");
  shade.addColorStop(1, "rgba(0,0,0,0)");
  context.fillStyle = shade;
  context.fillRect(map.x, map.y, map.width, map.height * 0.35);
  context.fillStyle = "#ffffff";
  context.font = `900 ${Math.max(22, Math.round(map.width * 0.045))}px system-ui, sans-serif`;
  context.fillText("全国城市足迹", map.x + 26, map.y + 42);
  context.restore();
  context.strokeStyle = palette.border;
  context.lineWidth = 2;
  roundedPath(context, map.x, map.y, map.width, map.height, 22);
  context.stroke();

  const chipTop = model.listRect.y + 4;
  const chipBottom = model.posterRect.y - 10;
  let chipX = model.listRect.x;
  let chipY = chipTop;
  const lineHeight = Math.max(32, (chipBottom - chipTop) / 2);
  context.font = `850 ${Math.max(13, Math.round(model.listRect.width * 0.018))}px system-ui, sans-serif`;
  for (const chip of model.chips) {
    const label = `${chip.label} · ${chip.count}`;
    const chipWidth = Math.min(model.listRect.width, context.measureText(label).width + 30);
    if (chipX + chipWidth > model.listRect.x + model.listRect.width && chipX > model.listRect.x) {
      chipX = model.listRect.x;
      chipY += lineHeight;
    }
    if (chipY + lineHeight > model.posterRect.y) break;
    roundedPath(context, chipX, chipY, chipWidth, lineHeight - 6, (lineHeight - 6) / 2);
    context.fillStyle = alphaSurface(palette.surface, 0.88);
    context.fill();
    context.fillStyle = palette.text;
    context.fillText(label, chipX + 15, chipY + lineHeight * 0.62);
    chipX += chipWidth + 8;
  }

  for (const slot of model.slots) {
    await drawPoster(context, slot.record, slot.rect, palette, options.showDetails, slot.emphasis,slot.editorial);
  }
}

async function drawPoster(
  context: CanvasRenderingContext2D,
  record: EventRecord,
  slot: Rect,
  palette: PaletteDefinition,
  showDetails: PosterDetails,
  emphasis: PosterSlot["emphasis"] = "normal",
  editorial=false,
) {
  context.save();
  const radius = editorial?7:Math.min(10,Math.max(3,Math.min(slot.width,slot.height)*0.03));
  roundedPath(context,slot.x,slot.y,slot.width,slot.height,radius);
  context.fillStyle=palette.surface;
  context.fill();
  context.clip();
  const image = await loadMediaImage(primaryMedia(record));
  const actual = fittedPosterRect(slot,image ? image.naturalWidth/image.naturalHeight : recordPosterRatio(record));
  if(image) drawContain(context,image,slot.x,slot.y,slot.width,slot.height,0);
  else drawFallback(context,record,actual.x,actual.y,actual.width,actual.height);
  drawDetails(context,record,actual,showDetails);
  context.restore();
  context.strokeStyle=palette.border;
  context.lineWidth=1;
  roundedPath(context,slot.x,slot.y,slot.width,slot.height,radius);
  context.stroke();
}

function drawShareHeader(context: CanvasRenderingContext2D, spec: CanvasSpec, options: ExportOptions, palette: PaletteDefinition) {
  const x=spec.padding;
  const custom=options.headline.trim();
  const summary=formatShareSummary(options.records);
  const title=shareTitleSize(spec);
  const meta=shareMetaSize(spec);
  const brand=shareBrandSize(spec);
  const brandWidth=brand+spec.width*0.145;
  const maxWidth=spec.width-spec.padding*2-(options.showBrand?brandWidth+20:0);
  context.save();
  context.textBaseline="top";
  context.fillStyle=palette.text;
  context.font=`800 ${title}px system-ui, sans-serif`;
  context.fillText(trimText(context,custom||summary,maxWidth),x,spec.padding);
  if(custom){
    context.fillStyle=palette.muted;
    context.font=`650 ${meta}px system-ui, sans-serif`;
    context.fillText(summary,x,spec.padding+title*1.15);
  }
  context.restore();
  if(options.showBrand) drawBrandLockup(context,spec.width-spec.padding-brandWidth,spec.padding,palette,brand);
}

function drawShareFooter(context: CanvasRenderingContext2D, spec: CanvasSpec, options: ExportOptions, palette: PaletteDefinition) {
  if(!options.showStats) return;
  const cities=new Set(options.records.map(record=>record.city).filter(Boolean)).size;
  const watched=options.records.filter(record=>effectiveStatus(record)==="watched").length;
  context.save();
  context.textAlign="right";
  context.textBaseline="bottom";
  context.fillStyle=palette.muted;
  context.font=`650 ${shareMetaSize(spec)}px system-ui, sans-serif`;
  context.fillText(`${cities} 城市 · ${watched} 已看`,spec.width-spec.padding,spec.height-spec.padding);
  context.restore();
}

function drawBackground(context: CanvasRenderingContext2D, width: number, height: number, palette: PaletteDefinition) {
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, palette.background[0]);
  gradient.addColorStop(1, palette.background[1]);
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

}

function drawDetails(context: CanvasRenderingContext2D, record: EventRecord, rect: Rect, details: PosterDetails) {
  const lines=posterDetailsLines(record,details);
  if(!lines.length) return;
  const {inset,maxFont,meta,lineHeight,height}=posterOverlayMetrics(rect,lines);
  const top=rect.y+rect.height-height;
  context.save();
  const shade=context.createLinearGradient(0,top,0,rect.y+rect.height);
  shade.addColorStop(0,"rgba(0,0,0,0)");
  shade.addColorStop(0.36,"rgba(0,0,0,.48)");
  shade.addColorStop(1,"rgba(0,0,0,.78)");
  context.fillStyle=shade;
  context.fillRect(rect.x,top,rect.width,height);
  context.textBaseline="bottom";
  lines.forEach((line,index)=>{
    const size=line.kind==="title"?maxFont:meta;
    context.font=`${line.kind==="title"?700:600} ${size}px system-ui, sans-serif`;
    context.fillStyle=line.kind==="title"?"#fff":"rgba(255,255,255,.94)";
    context.fillText(trimText(context,line.text,Math.max(1,rect.width-inset*2)),rect.x+inset,rect.y+rect.height-inset-(lines.length-1-index)*lineHeight);
  });
  context.restore();
}

function drawCover(context: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, width: number, height: number, background: string) {
  context.fillStyle = background;
  context.fillRect(x, y, width, height);
  const overscan = 1.025;
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight) * overscan;
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  context.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
}

function drawContain(context: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, width: number, height: number, inset = Math.max(2, Math.min(width, height) * 0.018)) {
  const availableWidth = Math.max(1, width - inset * 2);
  const availableHeight = Math.max(1, height - inset * 2);
  const scale = Math.min(availableWidth / image.naturalWidth, availableHeight / image.naturalHeight);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  context.drawImage(
    image,
    x + (width - drawWidth) / 2,
    y + (height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
}

function drawFallback(context: CanvasRenderingContext2D, record: EventRecord, x: number, y: number, width: number, height: number) {
  const gradient = context.createLinearGradient(x, y, x + width, y + height);
  gradient.addColorStop(0, record.colors[0] || "#172229");
  gradient.addColorStop(1, record.colors[1] || "#47645d");
  context.fillStyle = gradient;
  context.fillRect(x, y, width, height);
  context.fillStyle = "rgba(255,255,255,.88)";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `900 ${Math.max(13, Math.min(width, height) * 0.11)}px system-ui, sans-serif`;
  context.fillText(trimText(context, record.title, width * 0.76), x + width / 2, y + height / 2);
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
}

function drawBrandMark(context: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const scale = size / 512;
  context.save();
  context.translate(x, y);
  context.scale(scale, scale);

  const roundedCard = (rx: number, ry: number, width: number, height: number, radius: number, color: string, angle: number, cx: number, cy: number) => {
    context.save();
    context.translate(cx, cy);
    context.rotate(angle * Math.PI / 180);
    context.translate(-cx, -cy);
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(rx, ry, width, height, radius);
    context.fill();
    context.restore();
  };

  roundedCard(92, 142, 220, 278, 34, "#0C4A40", -13, 202, 281);
  roundedCard(128, 112, 218, 294, 34, "#88A296", -5, 237, 259);

  context.save();
  context.translate(300, 250);
  context.rotate(9 * Math.PI / 180);
  context.translate(-300, -250);
  context.fillStyle = "#0A4A40";
  context.beginPath();
  context.roundRect(164, 78, 270, 330, 36);
  context.fill();

  context.fillStyle = "#F9EACB";
  context.beginPath();
  context.arc(314, 118, 19, 0, Math.PI * 2);
  context.fill();

  const beam = context.createLinearGradient(314, 136, 314, 357);
  beam.addColorStop(0, "#F7E8C8");
  beam.addColorStop(1, "#CCD5C7");
  context.fillStyle = beam;
  context.beginPath();
  context.moveTo(314, 136);
  context.lineTo(190, 357);
  context.lineTo(392, 357);
  context.closePath();
  context.fill();

  context.fillStyle = "#0A4A40";
  const person = (cx: number, headY: number, headR: number, left: number, right: number, bottom: number) => {
    context.beginPath();
    context.arc(cx, headY, headR, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.moveTo(left, bottom);
    context.bezierCurveTo(left + 2, bottom - 35, cx - 18, headY + headR, cx, headY + headR);
    context.bezierCurveTo(cx + 18, headY + headR, right - 2, bottom - 35, right, bottom);
    context.closePath();
    context.fill();
  };
  person(239, 335, 20, 205, 273, 401);
  person(307, 337, 23, 267, 347, 406);
  person(368, 346, 18, 340, 396, 405);

  context.save();
  context.translate(285, 336);
  context.rotate(-13 * Math.PI / 180);
  context.fillRect(-8, -37.5, 16, 75);
  context.restore();
  context.save();
  context.translate(335, 335);
  context.rotate(20 * Math.PI / 180);
  context.fillRect(-8, -39, 16, 78);
  context.restore();

  context.restore();
  context.restore();
}

function drawBrandLockup(context: CanvasRenderingContext2D, x: number, y: number, palette: PaletteDefinition, size: number) {
  drawBrandMark(context,x,y,size);
  context.fillStyle=palette.text;
  context.font=`800 ${Math.round(size*0.43)}px system-ui, sans-serif`;
  context.textBaseline="middle";
  context.fillText("Live Memory",x+size+size*0.09,y+size/2);
  context.textBaseline="alphabetic";
}

function roundedPath(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
}

function wrapTextLines(context: CanvasRenderingContext2D, value: string, maxWidth: number, maxLines: number) {
  const text = value.trim();
  if (!text) return [""];
  const lines: string[] = [];
  let remaining = text;
  while (remaining && lines.length < maxLines) {
    if (context.measureText(remaining).width <= maxWidth) {
      lines.push(remaining);
      remaining = "";
      break;
    }
    let cut = remaining.length;
    while (cut > 1 && context.measureText(remaining.slice(0, cut)).width > maxWidth) cut -= 1;
    if (cut <= 1) {
      lines.push(trimText(context, remaining, maxWidth));
      remaining = "";
      break;
    }
    lines.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining && lines.length) lines[lines.length - 1] = trimText(context, `${lines[lines.length - 1]}${remaining}`, maxWidth);
  return lines;
}

function trimText(context: CanvasRenderingContext2D, value: string, maxWidth: number) {
  if (context.measureText(value).width <= maxWidth) return value;
  let output = value;
  while (output.length > 2 && context.measureText(`${output}…`).width > maxWidth) output = output.slice(0, -1);
  return `${output}…`;
}

function alphaSurface(value: string, alpha: number) {
  if (value.startsWith("#") && value.length === 7) {
    const r = Number.parseInt(value.slice(1, 3), 16);
    const g = Number.parseInt(value.slice(3, 5), 16);
    const b = Number.parseInt(value.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return value;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
