import { CardCloudReviewAction, RecordSyncCheck, type RecordSyncAcceptance } from "./RecordSyncCheck";
import { SyncInbox } from "./SyncInbox";
import { useCloudReconnect } from "./useCloudReconnect";
import type { MigrationReviewItem } from "../../core/application/reviewMigrationReadOnly";
import type { SyncPhase } from "../../core/application/synchronizeRecords";
import { isHistoricalImportInstruction } from "../../core/application/importInstructionNote";
import { archiveArtistOptions, compareArchiveRecords, type ArchiveSortDirection, type ArchiveSortField } from "../../core/application/archiveBrowse";
import { countArchiveFacets, emptyArchiveFacets, matchesArchiveFacets, matchesInsightFacets, type InsightFacets } from "../../core/application/archiveFacets";
import { FilteredCityWorkspace } from "./InsightFilters";
import { RealStatistics } from "./ArchiveStatistics";
import { archiveFieldLabels, normalizeArchiveFields, concertCountdown, type ArchiveFields, type ArchiveField, type ArchiveCardFields, type ArchiveCardMode } from "./archiveCardFields";
import { groupConcertThemes } from "../../core/application/concertThemes";
import { describeSyncAudit, describeSyncRun, type SyncStatusMessage } from "../../core/application/auditSyncReadOnly";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Pencil, MapPin, Images, Sparkles, Ticket, Wallet, CalendarDays, List, Clock3, ChartBar, CircleDollarSign, CalendarCheck, MoreHorizontal, Eye, Share2, Copy, Trash2, Map as MapIcon, Upload, ExternalLink, RefreshCw, Settings } from "lucide-react";
import { BrandMark } from "../../brand";
import { useAccess } from "../../access";
import { useExperienceTheme, type AppearanceMode } from "../../experience";
import type { AppSettings, EventRecord, MediaAsset, WorkspacePreferences } from "../../domain";
import { primaryMedia, mediaKindLabels, sourceLabels, categoryLabels, effectiveStatus } from "../../domain";
import { currentStorageScope, currentStorageEpoch, listRecords, normalizeRecord, readSettings, writeSettings, storageScopeKey } from "../../storage";
import type { V3SyncRuntime } from "../../infrastructure/createV3SyncRuntime";
import { resolveMediaSource, useCachedMediaSrc } from "../../mediaCache";
import { describeRealArchive } from "../../core/application/describeRealArchive";
import { saveRecordDraft } from "../../core/application/saveRecordDraft";
import { rememberLocalWriter, knownLocalWriter, canSaveLocalAccountDraft } from "../../core/application/localWriterMode";
import { confirmedThemeDraft } from "../../core/application/concertThemes";
import { IndexedDbRecordRepository } from "../../infrastructure/indexedDb/recordRepository";
import { RecordEditor } from "../../overlays";
import { PlatformLogo } from "../../TicketPlatform";
import { WatchPromotion } from "../../WatchPromotion";
import { blankRecord } from "../../seeds";
import { ShareStudio, type ShareFormat } from "../../shareStudio";
import { duplicateRecordForNextShow } from "../../recordActions";
import {readReceiptPointer,ledgerOwnerTag,ledgerReceiptUrl,exactActiveConcert} from "../../core/application/ticketReceiptHandoff";
import { createConcertReminderHandoff } from "../../core/application/concertReminderHandoff";
import { readConcertCatalogRequest, createConcertCatalogReply } from "../../core/application/concertCatalogHandoff";
import { hasPersonalCloudConnection,loadUserProfileBinding,settingsFromProfileBinding,saveUserProfileBinding,signInStorageWithAccount,hasSupabaseConfig } from "../../supabase";
import { TicketWatchEntry } from "../../TicketWatchEntry";
import { ConfirmDialog, ImageZoom, ImportDrawer } from "../../overlays";
import { V3MigrationPanel } from "../system/V3MigrationPanel";
import { FestivalNoteRepairCard } from "./FestivalNoteRepairCard";
import { keepNoteRepairSession, type NoteRepairUiSession } from "./noteRepairUiSession";
import { AccountSettingsCard, ArchiveViewSettings } from "./AccountSettingsCard";
import { ActionToolbar, WorkspaceShell } from "../system/WorkspaceShell";
import { useDialogBehavior } from "../useDialogBehavior";
import { AdaptivePoster } from "./AdaptivePoster";
import { EventStatusLabel, SemanticLabel } from "../SemanticLabel";
import {ConcertMediaRepairCard} from "./ConcertMediaRepairCard";
import {TitleCleanupCard} from "./TitleCleanupCard";
import {displayConcertTitle} from "../../core/application/eventTitle";
import { dominantPosterRatio } from "./posterFraming";
import {V3ArchiveCollections,collectionModes,type CollectionMode} from "./V3ArchiveCollections";
import "../system/preview.css";
import "./realWorkspace.css";
import "./v3ShareStudio.css";
import "./adaptivePoster.css";
import "./v3ArchiveRefinements.css";
import "./v3Collections.css";
import "./v3LiquidSystem.css";
import "./archiveDisplay.css";
import { ArchiveSearchEntry } from "./ArchiveSearchEntry";
import "./archiveToolbar.css";
import "./archiveReadingRoom.css";
import "./archiveTicketTypography.css";
import "./settingsRoom.css";
import "./archiveCatalogPages.css";

type Page = "档案" | "统计" | "城市" | "数据";
type Mode = "海报"|"时间线"|"列表"|CollectionMode;
const navigation: Array<Exclude<Page,"数据">> = ["档案", "统计", "城市"];
const archiveModes:Mode[]=["海报","时间线","列表"];
const viewGroups=[{label:"收藏",items:[["海报",Images],["画报",Sparkles],["票夹",Wallet],["票根",Ticket],["巡演主题",Ticket]]},{label:"浏览",items:[["时间线",Clock3],["日历",CalendarDays],["城市/场馆",MapPin],["行程",CalendarCheck],["列表",List]]},{label:"分析",items:[["票价",CircleDollarSign],["汇总",ChartBar]]}] as const;
const viewPreferenceKey="live-memory-v3-archive-view";
const sharedViewMarkerKey="live-memory-shared-default-view";
const autoSyncPreferenceKey="live-memory-v3-auto-sync";
type ArchiveDisplay = {mobileColumns:1|2|3|4;tint:boolean;inset:boolean;details:boolean;listColumns:"auto"|1|2|3;listColumnsExplicit?:true;captionSize:number;ratio:number;listTint:boolean;listDetails:boolean;listCaptionSize:number};
const displayKey="live-memory-v3-display-layout";
function readArchiveDisplay():ArchiveDisplay {
  try{const v=JSON.parse(localStorage.getItem(displayKey)||"{}");const captionSize=[.85,1,1.15].includes(v.captionSize)?v.captionSize:1;return {mobileColumns:[1,2,3,4].includes(v.mobileColumns)?v.mobileColumns:2,tint:v.tint!==false,inset:v.inset===true,details:v.details!==false,listColumns:v.listColumns===3?3:v.listColumns===2?2:v.listColumnsExplicit===true&&v.listColumns===1?1:"auto",listColumnsExplicit:v.listColumnsExplicit===true?true:undefined,captionSize,ratio:[0,.5,2/3,.75,.8,1].includes(v.ratio)?v.ratio:0,listTint:(v.listTint??v.tint)!==false,listDetails:(v.listDetails??v.details)!==false,listCaptionSize:[.85,1,1.15].includes(v.listCaptionSize)?v.listCaptionSize:captionSize};}catch{return {mobileColumns:2,tint:true,inset:false,details:true,listColumns:"auto",captionSize:1,ratio:0,listTint:true,listDetails:true,listCaptionSize:1};}
}
const sharedViews:Record<AppSettings["defaultView"],Mode>={poster:"海报",wallet:"票夹",ticket:"票根",timeline:"时间线",price:"票价",summary:"汇总",calendar:"日历",venue:"城市/场馆",list:"列表"};
function readAutoSyncPreference(){
  try{return readSettings().workspacePreferences?.autoSync??(window.localStorage.getItem(autoSyncPreferenceKey)!=="off");}
  catch{return true;}
}
function savedArchiveMode():Mode{
  try{
    const shared=readSettings().defaultView;
    const previous=window.localStorage.getItem(sharedViewMarkerKey);
    if(previous&&previous!==shared)return sharedViews[shared]||"海报";
    const stored=window.localStorage.getItem(viewPreferenceKey) as Mode|null;
    return stored && [...archiveModes,...collectionModes].includes(stored) ? stored : sharedViews[readSettings().defaultView]||"海报";
  }catch{return sharedViews[readSettings().defaultView]||"海报";}
}

function backToV2() {
  if(import.meta.env.VITE_V3_BETA==="1"){
    window.location.assign("https://qi-i.github.io/live-memory/");
    return;
  }
  const url = new URL(window.location.href);
  if (import.meta.env.VITE_V3_PRODUCTION === "1") {
    url.searchParams.set("v2-classic", "1");
  } else {
    url.searchParams.delete("v3-real-workspace");
  }
  window.location.assign(url.href);
}
function ArchiveCardCopy({record,fields,theme,compact=false}:{record:EventRecord;fields:ArchiveFields;theme?:string;compact?:boolean}){
  const date=compact?"":[fields.date&&record.date,fields.time&&record.time].filter(Boolean).join(" ");
  const place=[!compact&&fields.city&&record.city,fields.venue&&record.venue].filter(Boolean).join(" · ");
  const countdown=fields.countdown?concertCountdown(record):"";
  const seat=fields.seat&&record.seat;
  const price=fields.price&&record.price!=null?`¥${record.price}`:"";
  return <>
    {(fields.status||countdown)&&<small className="v3-copy-context">{fields.status&&<EventStatusLabel status={effectiveStatus(record)}/>} {countdown}</small>}
    {fields.title&&<strong title={record.title}>{displayConcertTitle(record.title,record.city)}</strong>}
    {fields.artists&&record.artists.length>0&&<small className="v3-copy-artist">{record.artists.join(" · ")}</small>}
    {fields.theme&&theme&&<small className="v3-copy-theme">{theme}</small>}
    {date&&<small className="v3-copy-date">{date}</small>}
    {place&&<small className="v3-copy-place">{place}</small>}
    {(seat||price)&&<small className="v3-poster-ticket-line">
      {seat&&<span className="v3-ticket-seat">{seat}</span>}
      {price&&<span className="v3-ticket-price">{price}</span>}
    </small>}
  </>;
}
function PosterCard({record,onOpen,onOpenMenu,frameRatio,onNaturalRatio,fields,theme}:{
  record:EventRecord;
  onOpen:(id:string)=>void;
  onOpenMenu:(record:EventRecord,pos:{x:number;y:number})=>void;
  frameRatio:number;
  onNaturalRatio:(id:string,ratio:number)=>void;
  fields:ArchiveFields;
  theme?:string;
}){
  const src=useCachedMediaSrc(primaryMedia(record));
  return <article className="v3-real-poster-card v3-interactive-card"
    data-record-id={record.id} data-v3-record-id={record.id}
    style={{"--poster-a":record.colors[0],"--poster-b":record.colors[1]} as React.CSSProperties}>
    <button className="v3-real-poster-open" type="button" onClick={()=>onOpen(record.id)}
      aria-label={"查看 "+record.title}>
      <AdaptivePoster className="v3-real-poster-image" src={src}
        alt={record.title+"海报"} frameRatio={frameRatio}
        onNaturalRatio={ratio=>onNaturalRatio(record.id,ratio)}/>
      <span className="v3-real-poster-meta">
        <ArchiveCardCopy record={record} fields={fields} theme={theme}/>
      </span>
    </button>
    <button className="v3-real-poster-edit v3-more-trigger" type="button"
      onClick={e=>{e.stopPropagation();const r=e.currentTarget.getBoundingClientRect();onOpenMenu(record,{x:r.right,y:r.bottom+6});}}
      aria-label={"更多操作 "+record.title}
      title="更多操作（或右键卡片）"><MoreHorizontal size={16} aria-hidden="true"/></button>
  </article>;
}
function RecordMediaPreview({media,onOpen}:{
  media:MediaAsset;onOpen:(media:MediaAsset)=>void;
}){
  const src=useCachedMediaSrc(media);
  return <button type="button" className="v3-real-media-preview" onClick={()=>onOpen(media)}>
    {src?<img src={src} alt={media.title||mediaKindLabels[media.kind]} loading="lazy"/>:
      <span>暂无预览</span>}
    <small>{mediaKindLabels[media.kind]}{media.title?" · "+media.title:""}</small>
  </button>;
}
function RecordDetail({record,onClose,onEdit,onDuplicate,onTrash,onShare,onZoom,recordSync,receiptUrl}:{
  receiptUrl?:string|null;
  record:EventRecord;onClose:()=>void;onEdit?:(record:EventRecord)=>void;
  onDuplicate?:(record:EventRecord)=>void;onTrash?:(record:EventRecord)=>void;
  onShare:(record:EventRecord)=>void;
  onZoom:(media:MediaAsset)=>void;
  recordSync?:{inspect:()=>Promise<MigrationReviewItem|null>;accept:(item:MigrationReviewItem)=>Promise<RecordSyncAcceptance>;inspectOnOpen?:boolean};
}){
  const src=useCachedMediaSrc(primaryMedia(record));
  const detailRef=useDialogBehavior<HTMLElement>({
    onClose, focusSelector:'button[aria-label="关闭档案详情"]',
  });
  return <div className="v3-real-modal-backdrop" role="presentation"
    onMouseDown={event=>{if(event.target===event.currentTarget)onClose();}}>
    <section ref={detailRef} className="v3-real-modal v3-real-rich-detail" role="dialog"
      aria-modal="true" aria-label={record.title+"（档案详情）"}
      style={{"--ticket-a":record.colors[0],"--ticket-b":record.colors[1]} as React.CSSProperties}>
      <header>
        <div><small className="v3-detail-event-status">{categoryLabels[record.category]} <EventStatusLabel status={effectiveStatus(record)}/></small><h2>{displayConcertTitle(record.title,record.city)}</h2>
          <span>{[record.date,record.city,record.venue].filter(Boolean).join(" · ")}</span></div>
        <div className="v3-real-detail-header-actions">
          {onEdit&&<button type="button" aria-label="编辑本机演出"
            onClick={()=>onEdit(record)}>编辑</button>}
          <button type="button" aria-label="关闭档案详情" onClick={onClose}>×</button>
        </div>
      </header>
      <div className="v3-real-modal-body">
        <button className="v3-real-modal-art" type="button"
          disabled={!primaryMedia(record)}
          onClick={()=>{const art=primaryMedia(record);if(art)onZoom(art);}}
          aria-label={primaryMedia(record)?"放大主海报":"此记录没有可放大的主海报"}>
          <AdaptivePoster src={src} alt={record.title+"海报"} frameRatio={2/3}/>
        </button>
        <div className="v3-detail-information">
          <div className="v3-detail-ticket">
            <div><small>票价</small><strong>{record.price!=null?"¥"+record.price.toLocaleString("zh-CN"):"未记录"}</strong></div>
            <div><small>座位</small><strong>{record.seat||"未记录"}</strong></div>
          </div>
        <dl>
          <dt>艺人</dt><dd>{record.artists.join("、")||"未填写"}</dd>
          <dt>演出时间</dt><dd>{record.date}{record.time?" "+record.time:""}</dd>
          <dt>场馆</dt><dd>{record.venue||"未填写"}{record.address?" · "+record.address:""}</dd>
          {record.sourceChannel&&<><dt>购买平台</dt><dd><PlatformLogo channel={record.sourceChannel}/>{sourceLabels[record.sourceChannel]}</dd></>}
          {record.companions.length>0&&<><dt>同行</dt><dd>{record.companions.join("、")}</dd></>}
        </dl>
        {record.tags.length>0&&<div className="v3-detail-tags" aria-label="演出标签">{record.tags.map((tag,i)=><span key={tag+"-"+i}>{tag}</span>)}</div>}
        </div>
      </div>
      {recordSync&&<RecordSyncCheck key={record.id} {...recordSync}/>}
      {((record.note&&!isHistoricalImportInstruction(record.note))||record.setlist.length>0)&&<section className="v3-detail-memories">
        {record.note&&!isHistoricalImportInstruction(record.note)&&<div><h3>备注</h3><p className="v3-real-detail-note">{record.note}</p></div>}
        {record.setlist.length>0&&<div><h3>演出歌单 <small>{record.setlist.length} 首</small></h3><ol>{record.setlist.map((song,i)=><li key={i}>{song}</li>)}</ol></div>}
      </section>}
      {record.media.length>0&&<section className="v3-real-detail-media">
        <h3>现场媒体 <small>· {record.media.length} 项</small></h3>
        <div className="v3-real-media-grid">
          {record.media.map(media=><RecordMediaPreview key={media.id} media={media} onOpen={onZoom}/>)}
        </div>
      </section>}
      <footer>
        <div className="v3-real-detail-actions">
          {receiptUrl&&<a className="v3-receipt-link" href={receiptUrl} rel="noreferrer" aria-label="在账本查找本场演出关联的购票记录">查找关联账单</a>}
          <button type="button" onClick={()=>onShare(record)}>分享本场</button>
          {onDuplicate&&<button type="button" onClick={()=>onDuplicate(record)}>复制为下一场</button>}
          {onTrash&&<button className="v3-real-detail-danger" type="button" onClick={()=>onTrash(record)}>移入回收站</button>}
          <button type="button" onClick={onClose}>返回档案</button>
        </div>
      </footer>
    </section>
  </div>;
}
function TimelineArt({record}:{record:EventRecord}){
  const src=useCachedMediaSrc(primaryMedia(record,["poster"]));
  return <AdaptivePoster className="v3-timeline-art" src={src} alt="" frameRatio={2/3}/>;
}
function RecordIndexCard({record,onOpen,onOpenMenu,frameRatio,fields,theme}:{
  record:EventRecord;
  onOpen:(id:string)=>void;
  onOpenMenu:(record:EventRecord,pos:{x:number;y:number})=>void;
  frameRatio:number;
  fields:ArchiveFields;
  theme?:string;
}){
  const src=useCachedMediaSrc(primaryMedia(record));
  return <article className="v3-real-index-row" data-record-id={record.id} data-v3-record-id={record.id} style={{"--poster-a":record.colors[0],"--poster-b":record.colors[1]} as CSSProperties}>
    <AdaptivePoster className="v3-real-index-thumb" src={src} alt="" frameRatio={frameRatio}/>
    <button type="button" className="v3-real-index-heading" aria-label={"查看 "+record.title} onClick={()=>onOpen(record.id)}>
      {fields.title&&<strong>{displayConcertTitle(record.title,record.city)}</strong>}
      <span className="v3-index-description">{[
        fields.artists&&record.artists.join(" · "),fields.theme&&theme,
        fields.countdown&&concertCountdown(record),
        fields.seat&&record.seat,fields.price&&record.price!=null&&`¥${record.price}`,
      ].filter(Boolean).join(" · ")}{fields.status&&<> <EventStatusLabel status={effectiveStatus(record)}/></>}</span>
    </button>
    <span className="v3-index-logistics"><time>{[fields.date&&record.date,fields.time&&record.time].filter(Boolean).join(" ")}</time><span>{[fields.city&&record.city,fields.venue&&record.venue].filter(Boolean).join(" · ")}</span></span>
    <div className="v3-real-index-actions">
      <button type="button" className="v3-more-trigger" aria-label={"更多操作 "+record.title} title="更多操作（或右键行）"
        onClick={e=>{e.stopPropagation();const r=e.currentTarget.getBoundingClientRect();onOpenMenu(record,{x:r.right,y:r.bottom+6});}}>
        <MoreHorizontal size={16} aria-hidden="true"/>
      </button>
    </div>
  </article>;
}
export function V3RealWorkspace() {
  const [collectionToolbar,setCollectionToolbar]=useState<HTMLDivElement|null>(null);
  const access=useAccess();
  const { appearance, setAppearance } = useExperienceTheme();
  const [page,setPage]=useState<Page>("档案");
  const settingsHeading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(page==="数据")settingsHeading.current?.focus();},[page]);
  const [insightSelections,setInsightSelections]=useState<{scope:string;stats:InsightFacets;city:InsightFacets}>({
    scope:"",stats:emptyArchiveFacets,city:emptyArchiveFacets,
  });
  const [showLegacyDiagnostics,setShowLegacyDiagnostics]=useState(false);
  const [sharedSettings,setSharedSettings]=useState(readSettings);
  const [profilePending,setProfilePending]=useState(access.mode==="account");
  const profileQueue=useRef<Promise<unknown>>(Promise.resolve());
  const [profileUnsynced,setProfileUnsynced]=useState(false);
  const [mode,setMode]=useState<Mode>(savedArchiveMode);
  const [display,setDisplay]=useState(readArchiveDisplay);
  const updateDisplay=(patch:Partial<ArchiveDisplay>)=>setDisplay(current=>{const next={...current,...patch};try{localStorage.setItem(displayKey,JSON.stringify(next));}catch{}return next;});
  useEffect(()=>{
    try{window.localStorage.setItem(viewPreferenceKey,mode);window.localStorage.setItem(sharedViewMarkerKey,sharedSettings.defaultView);}catch{ /* private browsing */ }
  },[mode,sharedSettings.defaultView]);
  const [search,setSearch]=useState("");
  const [filterStatus,setFilterStatus]=useState<"all"|"watched"|"planned"|"wish">("all");
  const [filterCity,setFilterCity]=useState("");
  const [filterYear,setFilterYear]=useState("");
  const [filterFrom,setFilterFrom]=useState("");
  const [filterTo,setFilterTo]=useState("");
  const [filterCategory,setFilterCategory]=useState("");
  const [filterArtist,setFilterArtist]=useState("");
  const [filterTag,setFilterTag]=useState("");
  const [advancedFilters,setAdvancedFilters]=useState(false);
  const [favoritesOnly,setFavoritesOnly]=useState(false);
  const [sortMode,setSortMode]=useState<ArchiveSortField>("date");
  const [sortDirection,setSortDirection]=useState<ArchiveSortDirection>("desc");
  const filterTrigger=useRef<HTMLButtonElement>(null);
  const closeArchiveFilters=()=>{setAdvancedFilters(false);filterTrigger.current?.focus();};
  useEffect(()=>{
    const closeInactive=(event:PointerEvent)=>{
      if(!(event.target instanceof Node))return;
      const layout=document.querySelector<HTMLDetailsElement>(".v3-archive-display-menu[open]");
      if(layout&&!layout.contains(event.target))layout.open=false;
    };
    document.addEventListener("pointerdown",closeInactive);
    return ()=>document.removeEventListener("pointerdown",closeInactive);
  },[]);
  const [snapshot,setSnapshot]=useState<{scope:string;records:EventRecord[];error:string;busy:boolean}>({
    scope:"",records:[],error:"",busy:true,
  });
  const [reload,setReload]=useState(0);
  const [localMutation,setLocalMutation]=useState(0);
  const [{id:selectedId,cloudPreview},setSelection]=useState<{id:string|null;cloudPreview:boolean}>({id:null,cloudPreview:false});
  const setSelectedId=(id:string|null)=>setSelection({id,cloudPreview:false});
  const [cardMenu,setCardMenu]=useState<{record:EventRecord;x:number;y:number}|null>(null);
  const [sharing,setSharing]=useState(false);
  const [shareRecord,setShareRecord]=useState<EventRecord|null>(null);
  const [shareGroup,setShareGroup]=useState<{scope:string;ids:string[];title:string}|null>(null);
  const [zoomMedia,setZoomMedia]=useState<MediaAsset|null>(null);
  const [deleteCandidate,setDeleteCandidate]=useState<EventRecord|null>(null);
  const [importOpen,setImportOpen]=useState(false);
  const [shareFormat,setShareFormat]=useState<ShareFormat>("adaptive-portrait");
  const [restoreBusy,setRestoreBusy]=useState(false);
  const [exportBusy,setExportBusy]=useState(false);
  const [restorePreview,setRestorePreview]=useState<{
    scope:string;name:string;document:unknown;records:number;assets:number;bytes:number;
  }|null>(null);
  const [editing,setEditing]=useState<{draft:EventRecord;baseline:EventRecord|null;scope:string}|null>(null);
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    if(!notice)return;
    const timer=window.setTimeout(()=>setNotice(""),Math.min(14000,Math.max(5000,notice.length*90)));
    return ()=>window.clearTimeout(timer);
  },[notice]);
  const [syncIssue,setSyncIssue]=useState<SyncStatusMessage | null>(null);
  const [syncRevision,setSyncRevision]=useState(0);
  const [blockedMedia,setBlockedMedia]=useState<readonly string[]>([]);
  const statusGeneration=useRef(0);
  const [mapEditor,setMapEditor]=useState<{scope:string;map:AppSettings["map"]}|null>(null);
  const [mapRevision,setMapRevision]=useState(0);
  const [cloudMode,setCloudMode]=useState<{scope:string;mode:"v2"|"v3";error:string}>({
    scope:"",mode:"v2",error:"",
  });
  const accountRuntime=useRef<{scope:string;runtime:V3SyncRuntime}|null>(null);
  const rescueStarted=useRef<Set<string>>(new Set());
  const [syncBusy,setSyncBusy]=useState(false);
  const syncInFlight=useRef(false);
  const [autoSyncEnabled,setAutoSyncEnabled]=useState(readAutoSyncPreference);
  const lastAutoSyncAt=useRef(0);
  const [transferApproval,setTransferApproval]=useState<{
    scope:string;push:number;pull:number;
  }|null>(null);
  const [posterRatios,setPosterRatios]=useState<Record<string,number>>({});
  const actualScope=currentStorageScope();
  const repairUi=useRef<NoteRepairUiSession|null>(null);
  const noteRepairSession=repairUi.current=keepNoteRepairSession(repairUi.current,actualScope,currentStorageEpoch());
  const insightSelection=insightSelections.scope===actualScope ? insightSelections :
    {scope:actualScope,stats:emptyArchiveFacets,city:emptyArchiveFacets};
  const changeInsightSelection=(pageKey:"stats"|"city",selection:InsightFacets)=>
    setInsightSelections(current=>({...(current.scope===actualScope?current:insightSelection),[pageKey]:selection}));
  const cardFieldsKey=actualScope ? `live-memory-v3-card-fields:${actualScope}` : "";
  const [cardFieldOverride,setCardFieldOverride]=useState<{key:string;value:ArchiveCardFields}|null>(null);
  const cardFields=useMemo(()=>{
    if(cardFieldOverride&&cardFieldOverride.key===cardFieldsKey)return cardFieldOverride.value;
    let raw:unknown=null;
    try{if(cardFieldsKey)raw=JSON.parse(localStorage.getItem(cardFieldsKey)||"null");}catch{/* restore defaults */}
    return normalizeArchiveFields(raw,display);
  },[cardFieldOverride,cardFieldsKey,display]);
  const updateCardField=(mode:ArchiveCardMode,field:ArchiveField,checked:boolean)=>{
    if(!cardFieldsKey||actualScope!==currentStorageScope())return;
    const next={...cardFields,[mode]:{...cardFields[mode],[field]:checked}};
    setCardFieldOverride({key:cardFieldsKey,value:next});
    try{localStorage.setItem(cardFieldsKey,JSON.stringify(next));}catch{/* retain session choice */}
  };

  const accountEndpoint=String(import.meta.env.VITE_ACCOUNT_SUPABASE_URL||"");
  useEffect(()=>{
    const scope=currentStorageScope();
    let alive=true;
    const local=readSettings();
    setSharedSettings(local);
    setAutoSyncEnabled(readAutoSyncPreference());
    if(access.mode==="account"&&local.workspacePreferences?.appearance)setAppearance(local.workspacePreferences.appearance);
    const pendingKey=storageScopeKey("live-memory-settings-pending",scope);
    const hasPending=access.mode==="account"&&Boolean(localStorage.getItem(pendingKey));
    setProfileUnsynced(hasPending);
    setProfilePending(access.mode==="account");
    if(access.mode==="account")void (async()=>{
      try{
        const profile=await loadUserProfileBinding(local);
        if(!alive||currentStorageScope()!==scope)return;
        let next=profile&&!hasPending?settingsFromProfileBinding(local,profile):local;
        if(next.storageMode==="supabase"&&hasSupabaseConfig(next)){
          try{next=(await signInStorageWithAccount(next)).settings;}catch{/* keep the saved connection configuration */}
        }
        if(!alive||currentStorageScope()!==scope)return;
        setSharedSettings(writeSettings(next));
        if(next.workspacePreferences?.appearance)setAppearance(next.workspacePreferences.appearance);
        if(typeof next.workspacePreferences?.autoSync==="boolean")setAutoSyncEnabled(next.workspacePreferences.autoSync);
        setMapRevision(n=>n+1);
        if(next.defaultView!==local.defaultView)setMode(sharedViews[next.defaultView]||"海报");
      }catch{if(alive&&currentStorageScope()===scope)setNotice("账号设置暂未同步，继续使用本机设置。");}
      finally{if(alive&&currentStorageScope()===scope)setProfilePending(false);}
    })();
    return ()=>{alive=false;};
  },[actualScope,access.mode]);
  const saveSharedSettings=async(next:AppSettings)=>{
    const scope=currentStorageScope();
    if(!scope||scope!==actualScope||profilePending)throw Error("当前账号设置尚未准备就绪");
    if(access.mode==="account"&&scope!==access.user?.id.toLowerCase())throw Error("账号已切换");
    const previous=readSettings();
    const saved=writeSettings(next);
    setSharedSettings(saved);
    if(saved.defaultView!==previous.defaultView)setMode(sharedViews[saved.defaultView]||"海报");
    if(JSON.stringify(previous.map)!==JSON.stringify(saved.map))setMapRevision(n=>n+1);
    if(access.mode==="account"){
      const key=storageScopeKey("live-memory-settings-pending",scope);
      const token=crypto.randomUUID();
      localStorage.setItem(key,token);setProfileUnsynced(true);
      const operation=profileQueue.current.catch(()=>{}).then(async()=>{
        if(currentStorageScope()!==scope)throw Error("账号已切换");
        if(localStorage.getItem(key)!==token)return;
        await saveUserProfileBinding(saved,scope);
        if(currentStorageScope()===scope&&localStorage.getItem(key)===token){localStorage.removeItem(key);setProfileUnsynced(false);}
      });
      profileQueue.current=operation;
      try{await operation;}
      catch{throw Error("已保存到本机，账号设置同步未完成，请重新保存。");}
    }
  };
  const savePreferences=(patch:WorkspacePreferences)=>{
    const latest=readSettings();
    void saveSharedSettings({...latest,workspacePreferences:{...latest.workspacePreferences,...patch}}).catch(error=>setNotice(error.message));
  };
  const changeAppearance=(value:AppearanceMode)=>{if(profilePending)return;setAppearance(value);savePreferences({appearance:value});};
  const toggleAutoSync=()=>{if(profilePending)return;const value=!autoSyncEnabled;setAutoSyncEnabled(value);savePreferences({autoSync:value});};
  useEffect(()=>{
    const update=()=>setReload(value=>value+1);
    window.addEventListener("qihub-native-memory-accepted",update);
    return ()=>window.removeEventListener("qihub-native-memory-accepted",update);
  },[]);
  const permitted=access.mode==="account" || access.mode==="device";
  const validScope=permitted && Boolean(actualScope) &&
    (access.mode==="device" || actualScope===access.user?.id?.toLowerCase());
  const accountScope=access.mode==="account"&&validScope?actualScope:"";
  const {connection,attempt:connectionReload,begin:beginConnection,retry:reconnectCloud}=useCloudReconnect(accountScope);
  const runtimeReady=connection?.phase==="ready";
  useEffect(()=>{
    let alive=true;
    const scope=currentStorageScope();
    accountRuntime.current=null;
    const initialStatus=++statusGeneration.current;
    setBlockedMedia([]);
    setSyncIssue(null);
    const cached=access.mode==="account"&&validScope&&knownLocalWriter(localStorage,scope,accountEndpoint);
    setCloudMode(cached?{scope,mode:"v3",error:""}:{scope:"",mode:"v2",error:""});
    setTransferApproval(null);
    const checking=accountScope&&scope===accountScope?beginConnection():null;
    if(checking){
      const failed=(error?:unknown)=>{
        const status=syncStatusUnavailable(error);
        if(!alive||currentStorageScope()!==scope)return;
        if(knownLocalWriter(localStorage,scope,accountEndpoint))setCloudMode({scope,mode:"v3",error:""});
        else setCloudMode({scope,mode:"v2",error:"首次连接尚未完成账号核验，请联网后重试。"});
        checking.finish("failed",status);
      };
      if(!navigator.onLine){failed();return ()=>{alive=false;checking.cancel();accountRuntime.current=null;};}
      void (async()=>{
        const {createV3SyncRuntime}=await import("../../infrastructure/createV3SyncRuntime");
        const runtime=await createV3SyncRuntime(readSettings(),"secure-account");
        const mode=await runtime.writerMode();
        if(!alive||currentStorageScope()!==scope)return;
        rememberLocalWriter(localStorage,scope,accountEndpoint,mode);
        accountRuntime.current={scope,runtime};
        setCloudMode({scope,mode,error:""});
        let readyForRescue=false;
        let needsReload=false;
        if(mode==="v3"){
          try{
            const local=await listRecords();
            if(!alive||currentStorageScope()!==scope)return;
            if(local.length===0){
              const review=await runtime.audit();
              if(!alive||currentStorageScope()!==scope)return;
              if(!review.requiresMigrationReview &&
                 review.actions["push-new"]===0 &&
                 review.actions["pull-new"]>0){
                const recovered=await runtime.synchronize({
                  v2AutoSyncDisabled:true,restoreMissingOnly:true,
                });
                if(alive&&currentStorageScope()===scope){
                  if(recovered.downloadedIds.length){
                    needsReload=true;
                    setReload(n=>n+1);
                    setNotice(`已从账号云端恢复 ${recovered.downloadedIds.length} 条档案与原图引用。`);
                  }
                }
              }
            }else{
              const changed=await runtime.adoptMatchingLegacyBrowserHistory();
              if(alive&&currentStorageScope()===scope&&changed>0){
                needsReload=true;
                setReload(n=>n+1);
                setNotice(`已更新 ${changed} 条档案的媒体链接。`);
              }
              const review=await runtime.audit();
              if(!alive||currentStorageScope()!==scope)return;
              if(statusGeneration.current===initialStatus)setSyncIssue(describeSyncAudit(review));
            }
            readyForRescue=true;
          }catch{
            if(alive&&currentStorageScope()===scope){
              try{
                const audit=await runtime.audit();
                if(alive&&currentStorageScope()===scope&&statusGeneration.current===initialStatus)
                  setSyncIssue(describeSyncAudit(audit));
              }catch(error){
                if(alive&&currentStorageScope()===scope&&statusGeneration.current===initialStatus)setSyncIssue(syncStatusUnavailable(error));
              }
            }
          }
        }
        if(alive&&currentStorageScope()===scope){
          setCloudMode({scope,mode,error:""});
          checking.finish(mode==="v3"?"ready":"legacy",mode==="v3"?undefined:{
            label:"同步暂不可用",detail:"当前账号仍使用旧版云端档案，尚未启用新版同步。",
          });
        }
        if(alive&&readyForRescue&&!needsReload&&!rescueStarted.current.has(scope)){
          rescueStarted.current.add(scope);
          void import("../../infrastructure/supabase/rescueHistoricalCdnOriginals")
            .then(module=>module.rescueHistoricalCdnOriginals(
              scope,()=>alive&&currentStorageScope()===scope,
            ))
            .then(async result=>{
              if(!alive||currentStorageScope()!==scope)return;
              if(result.recovered>0){
                await runtime.synchronize({v2AutoSyncDisabled:true});
                if(alive&&currentStorageScope()===scope){
                  setNotice(`已将 ${result.recovered} 项历史海报/座位图原图复制到账号私有存储；${result.remaining} 项仍待回收。`);
                  setReload(n=>n+1);
                }
              }else if(result.failed>0){
                setNotice(`已检查历史媒体：${result.failed} 项原图暂无法从原网站获取，原链接和档案保持不变。`);
              }
            }).catch(()=>{});
        }
      })().catch(failed);
    }
    return ()=>{alive=false;checking?.cancel();accountRuntime.current=null;};
  },[access.mode,access.user?.id,validScope,actualScope,accountScope,beginConnection,connectionReload]);

  useEffect(()=>{
    let alive=true;
    const scope=currentStorageScope();
    setSelectedId(null);
    setCardMenu(null);
    setEditing(null);
    setZoomMedia(null);
    setDeleteCandidate(null);
    setImportOpen(false);
    setSharing(false);
    setShareGroup(null);
    setSnapshot({scope,records:[],error:"",busy:true});
    if (!validScope) {
      setSnapshot({scope,records:[],error:"当前尚无匹配的私有档案身份。",busy:false});
      return ()=>{alive=false;};
    }
    void listRecords().then(rows=>{
      if(!alive||currentStorageScope()!==scope)return;
      setSnapshot({scope,records:rows,error:"",busy:false});
    }).catch(()=>{
      if(alive&&currentStorageScope()===scope)setSnapshot({
        scope,records:[],error:"本机档案读取失败，未对任何数据进行更改。",busy:false,
      });
    });
    return ()=>{alive=false;};
  },[access.mode,access.user?.id,validScope,reload]);
  useEffect(()=>{setNotice("");setSyncIssue(null);setMapEditor(null);setRestorePreview(null);setSharing(false);setCardMenu(null);},[access.mode,access.user?.id]);
  const records=useMemo(()=>snapshot.scope===actualScope?snapshot.records:[],[snapshot.scope,snapshot.records,actualScope]);
  const captionsNeedThemes=mode==="海报"?cardFields.poster.theme:mode==="列表"&&cardFields.list.theme;
  const captionThemes=useMemo(()=>{
    const result=new Map<string,string>();
    if(captionsNeedThemes)for(const group of groupConcertThemes(snapshot.scope===actualScope?snapshot.records:[])){
      for(const theme of group.themes)if(theme.key!=="unknown")for(const record of theme.records){
        if(!result.has(record.id))result.set(record.id,theme.name);
      }
    }
    return result;
  },[actualScope,captionsNeedThemes,snapshot.records,snapshot.scope]);
  const ticketIntent=useRef(readReceiptPointer(window.location.hash));
  const [scopeHash,setScopeHash]=useState({scope:"",tag:""});
  useEffect(()=>{
    let active=true;if(!accountScope)return;
    void ledgerOwnerTag(accountScope).then(tag=>{if(active&&currentStorageScope()===accountScope)setScopeHash({scope:accountScope,tag});}).catch(()=>{});
    return()=>{active=false;};
  },[accountScope]);
  useEffect(()=>{
    const intent=ticketIntent.current;
    if(!intent||!accountScope||scopeHash.scope!==accountScope||!scopeHash.tag||
       currentStorageScope()!==accountScope||snapshot.scope!==accountScope||snapshot.busy||snapshot.error)return;
    ticketIntent.current=null;
    if(window.location.hash.startsWith("#qi-ticket-v1:"))window.history.replaceState(window.history.state,"",window.location.pathname+window.location.search);
    const matched=exactActiveConcert(snapshot.records,intent,scopeHash.tag);
    if(matched)setSelectedId(matched);
    else setNotice("当前账号没有可打开的对应演出。");
  },[snapshot,accountScope,scopeHash]);
  const catalogReplySent=useRef("");
  useEffect(()=>{
    const request=readConcertCatalogRequest(window.location.search);
    if(!request||!window.opener||access.mode!=="account"||!validScope||snapshot.busy||snapshot.error||
       snapshot.scope!==actualScope||actualScope!==currentStorageScope()||catalogReplySent.current===request.request)return;
    const message=createConcertCatalogReply(snapshot.records,request.request);
    window.opener.postMessage(JSON.stringify(message),request.target);
    catalogReplySent.current=request.request;
    window.close();
  },[access.mode,validScope,snapshot,actualScope]);
  const frameRatio=useMemo(()=>dominantPosterRatio(Object.values(posterRatios)),
    [posterRatios]);
  const measurePoster=(id:string,ratio:number)=>{
    setPosterRatios(previous=>previous[id]===ratio?previous:{...previous,[id]:ratio});
  };
  const visibleModel=useMemo(()=>describeRealArchive(records),[records]);
  const model=useMemo(()=>search.trim()?describeRealArchive(records,search):visibleModel,[records,search,visibleModel]);
  const facets=useMemo(()=>{
    const all=visibleModel.records;
    return {
      cities:[...new Set(all.map(row=>row.city.trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh")),
      years:[...new Set(all.map(row=>row.date.slice(0,4)).filter(y=>/^\d{4}$/.test(y)))].sort().reverse(),
      categories:[...new Set(all.map(row=>row.category))],
      artists:archiveArtistOptions(all),
      tags:[...new Set(all.flatMap(row=>row.tags).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh")),
    };
  },[visibleModel]);
  const active=useMemo(()=>model.records.filter(row=>
    matchesArchiveFacets(row,{status:filterStatus,city:filterCity,year:filterYear,category:filterCategory,artist:filterArtist})&&
    (!filterFrom||row.date>=filterFrom)&&
    (!filterTo||row.date<=filterTo)&&
    (!filterTag||row.tags.includes(filterTag))&&
    (!favoritesOnly||row.favorite)
  ).sort((a,b)=>compareArchiveRecords(a,b,sortMode,sortDirection)),
  [model.records,filterStatus,filterCity,filterYear,filterFrom,filterTo,filterCategory,filterArtist,filterTag,favoritesOnly,sortMode,sortDirection]);
  const filterCount=[filterStatus!=="all",filterCity,filterYear,filterFrom||filterTo,filterCategory,filterArtist,filterTag,favoritesOnly].filter(Boolean).length;
  const extraFilterCount=[filterYear,filterFrom||filterTo,filterTag,favoritesOnly].filter(Boolean).length;
  const filterApplied=filterCount>0||Boolean(search.trim());
  const clearArchiveFilters=()=>{
    setSearch("");setFilterStatus("all");setFilterCity("");setFilterYear("");
    setFilterFrom("");setFilterTo("");
    setFavoritesOnly(false);setSortMode("date");setSortDirection("desc");
    setFilterCategory("");setFilterArtist("");setFilterTag("");
  };
  const sortLabels:Record<ArchiveSortField,string>={date:"演出日期",city:"城市",artist:"艺人",category:"类型",edited:"编辑时间",price:"票价"};
  const activeArchiveTags=[
    filterStatus!=="all"?{key:"status",label:({watched:"已看",planned:"待看",wish:"想看"})[filterStatus],clear:()=>setFilterStatus("all")}:null,
    filterCity?{key:"city",label:filterCity,clear:()=>setFilterCity("")}:null,
    filterArtist?{key:"artist",label:facets.artists.find(artist=>artist.key===filterArtist)?.name||filterArtist,clear:()=>setFilterArtist("")}:null,
    filterCategory?{key:"category",label:categoryLabels[filterCategory as EventRecord["category"]],clear:()=>setFilterCategory("")}:null,
    filterYear?{key:"year",label:filterYear+"年",clear:()=>setFilterYear("")}:null,
    filterFrom||filterTo?{key:"date",label:[filterFrom||"不限",filterTo||"不限"].join(" 至 "),clear:()=>{setFilterFrom("");setFilterTo("");}}:null,
    filterTag?{key:"tag",label:filterTag,clear:()=>setFilterTag("")}:null,
    favoritesOnly?{key:"favorite",label:"仅收藏",clear:()=>setFavoritesOnly(false)}:null,
    sortMode!=="date"||sortDirection!=="desc"?{key:"sort",label:sortLabels[sortMode]+(sortDirection==="asc"?"升序":"降序"),clear:()=>{setSortMode("date");setSortDirection("desc");}}:null,
  ];

  const pageFacets=page==="统计"?insightSelection.stats:page==="城市"?insightSelection.city:null;
  const pageModel=useMemo(()=>pageFacets&&countArchiveFacets(pageFacets)>0
    ?describeRealArchive(visibleModel.records.filter(row=>matchesInsightFacets(row,pageFacets)))
    :visibleModel,[visibleModel,pageFacets]);
  const shareCandidates=page==="档案"?active:pageModel.records;
  const selected=useMemo(()=>selectedId?records.find(row=>row.id===selectedId&&!row.deletedAt):undefined,[records,selectedId]);
  const canEditLocal=validScope && access.mode==="device" && actualScope==="device-local";
  const canEditAccount=validScope && access.mode==="account" &&
    actualScope===cloudMode.scope && cloudMode.mode==="v3";
  const canEditLegacyAccount=validScope && access.mode==="account" &&
    actualScope===cloudMode.scope && cloudMode.mode==="v2" && !cloudMode.error;
  const canEdit=canEditLocal || canEditAccount || canEditLegacyAccount;

  const openRecordMenu=(record:EventRecord,x:number,y:number)=>{
    const width=220;
    const height=canEdit?264:156;
    const clampedX=Math.max(10,Math.min(x-width+28,window.innerWidth-width-10));
    const clampedY=Math.max(10,Math.min(y,window.innerHeight-height-10));
    setCardMenu({record,x:clampedX,y:clampedY});
  };

  useEffect(()=>{
    const onContextMenu=(event:globalThis.MouseEvent)=>{
      const target=event.target instanceof Element?event.target:null;
      const host=target?.closest<HTMLElement>("[data-v3-record-id]");
      if(!host?.closest(".v3-workspace-shell"))return;
      const record=records.find(item=>item.id===host.dataset.v3RecordId);
      if(!record)return;
      event.preventDefault();
      event.stopPropagation();
      const width=220;
      const height=canEdit?264:156;
      setCardMenu({
        record,
        x:Math.max(10,Math.min(event.clientX,window.innerWidth-width-10)),
        y:Math.max(10,Math.min(event.clientY,window.innerHeight-height-10)),
      });
    };
    document.addEventListener("contextmenu",onContextMenu);
    let timer:number|undefined,origin:{x:number;y:number;id:number;host:HTMLElement}|null=null,suppressUntil=0;
    const cancel=()=>{window.clearTimeout(timer);origin?.host.classList.toggle("is-long-pressing",false);origin=null;};
    const down=(event:PointerEvent)=>{
      if(event.pointerType!=="touch"&&event.pointerType!=="pen")return;
      cancel();const host=(event.target as Element)?.closest<HTMLElement>("[data-v3-record-id]");
      if(!host?.closest(".v3-workspace-shell")||host.closest(".v3-record-context-menu"))return;
      origin={x:event.clientX,y:event.clientY,id:event.pointerId,host};host.classList.add("is-long-pressing");
      timer=window.setTimeout(()=>{if(!origin)return;const at=origin;suppressUntil=Date.now()+900;cancel();at.host.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:at.x,clientY:at.y}));},460);
    };
    const move=(event:PointerEvent)=>{if(origin&&event.pointerId===origin.id&&Math.hypot(event.clientX-origin.x,event.clientY-origin.y)>9)cancel();};
    const click=(event:MouseEvent)=>{if(Date.now()<suppressUntil&&(event.target as Element)?.closest("[data-v3-record-id]")&&!(event.target as Element)?.closest(".v3-record-context-menu")){event.preventDefault();event.stopImmediatePropagation();suppressUntil=0;}};
    document.addEventListener("pointerdown",down,{passive:true});document.addEventListener("pointermove",move,{passive:true});document.addEventListener("pointerup",cancel);document.addEventListener("pointercancel",cancel);document.addEventListener("scroll",cancel,true);document.addEventListener("click",click,true);
    return ()=>{cancel();document.removeEventListener("contextmenu",onContextMenu);document.removeEventListener("pointerdown",down);document.removeEventListener("pointermove",move);document.removeEventListener("pointerup",cancel);document.removeEventListener("pointercancel",cancel);document.removeEventListener("scroll",cancel,true);document.removeEventListener("click",click,true);};
  },[records,canEdit]);

  useEffect(()=>{
    if(!cardMenu)return;
    const onPointerDown=(event:PointerEvent)=>{
      const target=event.target instanceof Element?event.target:null;
      if(target?.closest(".v3-record-context-menu,.v3-more-trigger"))return;
      setCardMenu(null);
    };
    const close=()=>setCardMenu(null);
    const onKeyDown=(event:KeyboardEvent)=>{if(event.key==="Escape")close();};
    window.addEventListener("pointerdown",onPointerDown);
    window.addEventListener("scroll",close,true);
    window.addEventListener("resize",close);
    window.addEventListener("keydown",onKeyDown);
    return ()=>{
      window.removeEventListener("pointerdown",onPointerDown);
      window.removeEventListener("scroll",close,true);
      window.removeEventListener("resize",close);
      window.removeEventListener("keydown",onKeyDown);
    };
  },[cardMenu]);

  const requireAuthorizedWriter=async (scope:string)=>{
    if(currentStorageScope()!==scope)throw Error("V3_ACCOUNT_SESSION_CHANGED");
    // Local record CAS does not require WAN. Cloud transfers still verify
    // owner identity and server writer mode on every delivery.
    if(canEditAccount&&canSaveLocalAccountDraft(scope,currentStorageScope(),access.user?.id,
      knownLocalWriter(localStorage,scope,accountEndpoint)||accountRuntime.current?.scope===scope))return;
    if(canEditAccount || canEditLegacyAccount){
      const active=accountRuntime.current;
      if(!active||active.scope!==scope)throw Error("V3_WRITER_AUTH_REQUIRED");
      const serverMode=await active.runtime.writerMode();
      if(serverMode!==(canEditAccount?"v3":"v2"))
        throw Error("V3_WRITER_MODE_CHANGED");
    }else if(!canEditLocal){
      throw Error("V3_WRITER_NOT_ACTIVE");
    }
    if(currentStorageScope()!==scope)throw Error("V3_ACCOUNT_SESSION_CHANGED");
  };
  const localSaved=()=>{lastAutoSyncAt.current=0;setLocalMutation(n=>n+1);setReload(n=>n+1);};
  const startEdit=(record:EventRecord|null)=>{
    if(!canEdit) return;
    setEditing({draft:record??blankRecord(),baseline:record??null,scope:actualScope});
    setSelectedId(null);
  };
  const confirmTourTheme=async(rows:EventRecord[],artist:string,name:string)=>{
    const scope=actualScope;
    if(!canEdit||currentStorageScope()!==scope)throw Error("当前档案不可编辑");
    const drafts=rows.map(row=>confirmedThemeDraft(row,artist,name));
    let saved=0;
    try{
      for(let i=0;i<rows.length;i++){
        await requireAuthorizedWriter(scope);
        if(currentStorageScope()!==scope)throw Error("账号已切换");
        const result=await saveRecordDraft(new IndexedDbRecordRepository(scope),drafts[i],rows[i]);
        if(result.status!=="saved")throw Error("有场次已被其他端编辑");
        saved++;
      }
      if(currentStorageScope()===scope)setNotice("已确认 "+saved+" 场巡演主题；尚未上传云端。");
    }catch(e){
      if(currentStorageScope()===scope)setNotice("已保存 "+saved+" / "+rows.length+" 场，后续已停止，请重新核对。");
      throw Error("已保存 "+saved+" / "+rows.length+" 场："+(e instanceof Error?e.message:"操作中断"));
    }finally{if(saved&&currentStorageScope()===scope){setTransferApproval(null);setReload(n=>n+1);}}
  };

  const requestDuplicate=(record:EventRecord)=>{
    if(!canEdit){setNotice("当前档案暂不可编辑，请检查账号连接。");return;}
    setEditing({draft:duplicateRecordForNextShow(record),baseline:null,scope:actualScope});
    setSelectedId(null);
  };
  const trashRecord=async(record:EventRecord)=>{
    if(!canEdit || currentStorageScope()!==actualScope)throw Error("V3_ACCOUNT_WRITER_NOT_ACTIVE");
    await requireAuthorizedWriter(actualScope);
    const timestamp=new Date().toISOString();
    const result=await saveRecordDraft(new IndexedDbRecordRepository(actualScope),
      {...record,deletedAt:timestamp,updatedAt:timestamp},record);
    if(result.status!=="saved")throw Error("V3_RECORD_EDITED_ELSEWHERE");
    if(currentStorageScope()!==actualScope)throw Error("V3_ACCOUNT_SESSION_CHANGED");
    setSelectedId(null);
    setNotice("已移入回收站，原图已保留。");
    setReload(n=>n+1);
  };
  const restoreTrashedRecord=async(record:EventRecord)=>{
    const scope=actualScope;
    try{
      if(!canEdit||!record.deletedAt||scope!==currentStorageScope())return;
      await requireAuthorizedWriter(scope);
      const {deletedAt: _deletedAt,...restored}=record;
      const result=await saveRecordDraft(new IndexedDbRecordRepository(scope),{...restored,updatedAt:new Date().toISOString()},record);
      if(result.status!=="saved")throw Error("记录已在其他设备或标签页修改，请刷新后重试。");
      if(currentStorageScope()!==scope)return;
      setTransferApproval(null);
      setNotice("档案已从回收站恢复。");
      setReload(n=>n+1);
    }catch(error){if(currentStorageScope()===scope)setNotice(error instanceof Error?error.message:"恢复未完成");}
  };

  const saveLocalDraft=async (draft:EventRecord)=>{
    if(!canEdit || !editing || editing.scope!==currentStorageScope()) {
      throw new Error("账号作用域已更改；未保存任何记录");
    }
    await requireAuthorizedWriter(editing.scope);
    const result=await saveRecordDraft(new IndexedDbRecordRepository(editing.scope),draft,editing.baseline);
    if(result.status==="review-required") {
      throw new Error("另一标签页已修改此记录。当前草稿保持打开；请复制修改内容并重新载入最新档案核对。");
    }
    if(currentStorageScope()!==editing.scope) throw new Error("保存期间账号已切换，请重新核查档案");
    setEditing(null);
    setTransferApproval(null);
    if(!canEditAccount&&!canEditLegacyAccount)setNotice("档案已保存。");
    localSaved();
  };

  const saveImportedRecord=async(record:EventRecord)=>{
    if(!importOpen) throw Error("V3_IMPORT_WRITER_NOT_ACTIVE");
    await insertArchiveRecord(record);
  };

  const insertArchiveRecord=async(record:EventRecord)=>{
    const scope=currentStorageScope();
    if(!canEdit || !scope || scope!==actualScope)
      throw Error("V3_IMPORT_WRITER_NOT_ACTIVE");
    if(!canEditLocal && !canEditAccount && !canEditLegacyAccount)
      throw Error("V3_IMPORT_SCOPE_NOT_ALLOWED");
    await requireAuthorizedWriter(scope);
    if(currentStorageScope()!==scope)throw Error("V3_IMPORT_ACCOUNT_CHANGED");
    const result=await saveRecordDraft(new IndexedDbRecordRepository(scope),record,null);
    if(result.status!=="saved")throw Error("V3_IMPORT_RECORD_ID_CONFLICT");
    if(currentStorageScope()!==scope)throw Error("V3_IMPORT_ACCOUNT_CHANGED");
    setTransferApproval(null);
  };

  const exportVerifiedLocalBackup=async()=>{
    if(!canEdit||exportBusy)return;
    const scope=currentStorageScope();
    const assertScope=()=>{
      if(currentStorageScope()!==scope)throw Error("V3_BACKUP_ACCOUNT_CHANGED");
    };
    setExportBusy(true);
    try{
      const {createPortableBackup,verifyPortableBackupDocument}=
        await import("../../core/application/portableMediaBackup");
      const {readAsDataUrl,downloadBlob}=await import("../../media");
      const {stableSerialize}=await import("../../core/sync/revision");
      assertScope();
      const original=await listRecords();
      assertScope();
      if(!original.length)throw Error("V3_BACKUP_EMPTY_LOCAL_ARCHIVE");
      const archive=await createPortableBackup(original,{
        assertScope,
        async load(asset){
          assertScope();
          const src=await resolveMediaSource(asset,true);
          assertScope();
          if(!src)throw Error("V3_BACKUP_MEDIA_UNAVAILABLE");
          const response=await fetch(src,{mode:"cors",credentials:"omit"});
          assertScope();
          if(!response.ok||response.type==="opaque")
            throw Error("V3_BACKUP_MEDIA_UNAVAILABLE");
          return response.blob();
        },
        encode:readAsDataUrl,
      });
      assertScope();
      const proof=await verifyPortableBackupDocument(archive);
      assertScope();
      const live=await listRecords();
      const baseline=new Map(original.map(row=>[row.id,stableSerialize(row)]));
      if(live.length!==original.length||baseline.size!==original.length||
        live.some(row=>baseline.get(row.id)!==stableSerialize(row)))
        throw Error("V3_BACKUP_LOCAL_CHANGED");
      assertScope();
      downloadBlob(JSON.stringify(archive),
        "live-memory-local-"+new Date().toISOString().slice(0,10)+".json",
        "application/json");
      setNotice(`已请求下载本机可恢复备份：${proof.records} 条记录、${proof.assets} 个原图文件，原图总计 ${proof.totalBytes} 字节。请独立保存并用恢复入口验证；此文件不包含其他设备的云端独有记录。`);
    }catch(error){
      setNotice("未生成完整本机备份：原图字节缺失、文件超限或导出期间记录变化。未更改任何数据。"+
        (error instanceof Error?error.message:""));
    }finally{setExportBusy(false);}
  };

  const exportAndroidConcertReminders=async()=>{
    if(!canEdit||snapshot.busy||syncBusy)return;
    const scope=currentStorageScope();
    try{
      const {downloadBlob}=await import("../../media");
      const {stableSerialize}=await import("../../core/sync/revision");
      const originals=await listRecords();
      if(scope!==currentStorageScope())throw Error("REMINDER_EXPORT_ACCOUNT_CHANGED");
      if(!originals.length){setNotice("当前设备没有演出记录可供导出。");return;}
      const baseline=new Map(originals.map(row=>[row.id,stableSerialize(row)]));
      const handoff=createConcertReminderHandoff(originals);
      const latest=await listRecords();
      if(scope!==currentStorageScope()||latest.length!==originals.length||
        latest.some(row=>baseline.get(row.id)!==stableSerialize(row))){
        throw Error("REMINDER_EXPORT_ARCHIVE_CHANGED");
      }
      downloadBlob(JSON.stringify(handoff),
        "live-memory-concert-reminders-"+new Date().toISOString().slice(0,10)+".json",
        "application/json");
      const candidates=handoff.records.filter(row=>
        !row.deletedAt&&row.status==="planned"&&["normal","rescheduled"].includes(row.recordState)&&row.time).length;
      setNotice(`已导出 ${handoff.records.length} 条演出日程（${candidates} 条待看且有开演时间）。含场馆、座位、取消标记，不含票根、订单或媒体；Qi-Ledger 导入时按演出时区、未来时间及通知权限决定实际排程。`);
    }catch(error){
      setNotice("演出提醒导出失败，未改变档案。"+
        (error instanceof Error?" "+error.message:""));
    }
  };

  const inspectRestore=async(file?:File)=>{
    if(!file||!canEdit||restoreBusy)return;
    const scope=currentStorageScope();
    setRestoreBusy(true);setRestorePreview(null);
    try{
      if(file.size>400*1024*1024)throw Error("V3_RESTORE_FILE_TOO_LARGE");
      const parsed:unknown=JSON.parse(await file.text());
      if(currentStorageScope()!==scope)throw Error("V3_RESTORE_ACCOUNT_CHANGED");
      const {verifyPortableBackupDocument}=await import("../../core/application/portableMediaBackup");
      const {stableSerialize}=await import("../../core/sync/revision");
      const checked=await verifyPortableBackupDocument(parsed);
      if(currentStorageScope()!==scope)throw Error("V3_RESTORE_ACCOUNT_CHANGED");
      const rows=(parsed as {records:EventRecord[]}).records;
      if(rows.some(row=>stableSerialize(normalizeRecord(row))!==stableSerialize(row))){
        throw Error("V3_RESTORE_NONCANONICAL_BACKUP");
      }
      setRestorePreview({scope,name:file.name,document:parsed,
        records:checked.records,assets:checked.assets,bytes:checked.totalBytes});
      setNotice(`已校验备份：${checked.records} 条记录、${checked.assets} 个原始媒体文件；仅本机增量恢复，不覆盖已有 ID。确认前不会写入。`);
    }catch(error){
      setNotice("备份预检未通过（格式、原图 SHA-256 或规范化字段不一致）；没有写入任何记录。"+
        (error instanceof Error?" "+error.message:""));
    }finally{setRestoreBusy(false);}
  };
  const confirmRestore=async()=>{
    const preview=restorePreview;
    if(!preview||restoreBusy||!canEdit||preview.scope!==currentStorageScope())return;
    setRestoreBusy(true);
    try{
      await requireAuthorizedWriter(preview.scope);
      const {restoreVerifiedPortableArchive}=await import("../../core/application/restoreVerifiedPortableArchive");
      const result=await restoreVerifiedPortableArchive(preview.document,
        new IndexedDbRecordRepository(preview.scope),
        ()=>{if(currentStorageScope()!==preview.scope)throw Error("V3_RESTORE_ACCOUNT_CHANGED");});
      setRestorePreview(null);
      setNotice(`已在单个本机事务中安全新增 ${result.inserted} 条、原样保留 ${result.alreadyPresent} 条；新增媒体回读核验 ${result.verifiedAssets} 项、${result.verifiedBytes} 字节。未启动云端写入。`);
      setReload(n=>n+1);
    }catch(error){
      const reason=error instanceof Error?error.message:"";
      setRestorePreview(null);
      setNotice("恢复未取得完整验收：未覆盖、清空或删除现有档案。如事务已提交但后续回读失败，已新增记录仍保留，需重新核验。"+reason);
    }finally{setRestoreBusy(false);}
  };

  // A queued, already authorized repair has its own owner/revision/media fence.
  // Failures unrelated to the selected record in bulk sync must not starve it.
  const runScopedQueuedRepair=async(scoped:NonNullable<typeof accountRuntime.current>)=>{
    if(accountRuntime.current!==scoped||currentStorageScope()!==scoped.scope||
      !navigator.onLine||document.hidden)return null;
    return scoped.runtime.runQueuedConcertRepair();
  };

  const safeSync=async()=>{
    if(!canEditAccount||!runtimeReady||syncBusy||syncInFlight.current)return false;
    const scoped=accountRuntime.current;
    if(!scoped||scoped.scope!==currentStorageScope())return false;
    syncInFlight.current=true;
    ++statusGeneration.current;
    setSyncBusy(true);
    let phase:SyncPhase="account";
    let repairStarted=false;
    try{
      // The explicit Sync click already approves transfer of one-sided records.
      // Use the runtime's fenced snapshot instead of a separate full audit.
      const result=await scoped.runtime.synchronize({
        v2AutoSyncDisabled:true, initialTransferApproved:true, onPhase:value=>{phase=value;},
      });
      if(accountRuntime.current!==scoped||currentStorageScope()!==scoped.scope)throw Error("V3_ACCOUNT_SESSION_CHANGED");
      repairStarted=true;
      const repair=await runScopedQueuedRepair(scoped).catch(()=>null);
      if(accountRuntime.current!==scoped||currentStorageScope()!==scoped.scope)throw Error("V3_ACCOUNT_SESSION_CHANGED");
      setTransferApproval(null);
      const pending=describeSyncRun(result);
      setSyncIssue(pending);
      setBlockedMedia(result.mediaDeferredIds??[]);
      setNotice(`上传 ${result.uploadedIds.length} 条，下载 ${result.downloadedIds.length} 条。${pending?.detail??""}${repair?`演出资料已核验 ${repair.done} 条${repair.conflicts?`，${repair.conflicts} 条有实际版本差异`:""}${repair.pending?`，${repair.pending} 条待同步`:""}${repair.diagnostic?`（${({payload:"传输校验",preview:"资料校验",apply:"写入核验","local-mismatch":"本地版本核验"})[repair.diagnostic]}未通过）`:""}。`:""}`);
      setSyncRevision(n=>n+1);
      setReload(n=>n+1);
      return true;
    }catch(error){
      if(accountRuntime.current!==scoped||currentStorageScope()!==scoped.scope)return false;
      const status=syncStatusUnavailable(error,phase);
      const repair=repairStarted?null:await runScopedQueuedRepair(scoped).catch(()=>null);
      if(accountRuntime.current!==scoped||currentStorageScope()!==scoped.scope)return false;
      setSyncIssue(status);
      if(repair?.done)setSyncRevision(n=>n+1);
      setNotice(status.detail+(repair?.done?` 演出资料已核验 ${repair.done} 条。`:""));
      setReload(n=>n+1);
      return false;
    }finally{syncInFlight.current=false;setSyncBusy(false);}
  };
  useEffect(()=>{
    if(!runtimeReady||!autoSyncEnabled||!canEditAccount||cloudMode.mode!=="v3"||
      cloudMode.scope!==currentStorageScope())return;
    let active=true;
    let running=false;
    const check=async()=>{
      if(!active||running||syncInFlight.current||!navigator.onLine||document.hidden||
        syncBusy||snapshot.busy||editing||restoreBusy||exportBusy)return;
      if(Date.now()-lastAutoSyncAt.current<60_000)return;
      const scoped=accountRuntime.current;
      if(!scoped||scoped.scope!==currentStorageScope())return;
      running=true;
      syncInFlight.current=true;
      ++statusGeneration.current;
      lastAutoSyncAt.current=Date.now();
      let repairStarted=false;
      try{
        const result=await scoped.runtime.synchronize({
          v2AutoSyncDisabled:true,initialTransferApproved:false,ongoingAutoSync:true,
        });
        repairStarted=true;
        const repair=await runScopedQueuedRepair(scoped).catch(()=>null);
        // Cancelling the next scheduled check does not cancel an already accepted write.
        if(accountRuntime.current===scoped&&currentStorageScope()===scoped.scope){
          setSyncIssue(describeSyncRun(result));
          setBlockedMedia(result.mediaDeferredIds??[]);
          if(result.uploadedIds.length||result.downloadedIds.length||repair?.done)setSyncRevision(n=>n+1);
        }
        if(accountRuntime.current===scoped&&currentStorageScope()===scoped.scope&&
          (result.uploadedIds.length||result.downloadedIds.length||repair)){
          const fresh=await listRecords();
          if(accountRuntime.current!==scoped||currentStorageScope()!==scoped.scope)return;
          // Publish the committed records without resetting an editor opened meanwhile.
          setSnapshot({scope:scoped.scope,records:fresh,error:"",busy:false});
          setNotice(`已自动同步：上传 ${result.uploadedIds.length} 条，下载 ${result.downloadedIds.length} 条。${repair?`演出资料已核验 ${repair.done} 条${repair.conflicts?`，${repair.conflicts} 条有实际版本差异`:""}${repair.pending?`，${repair.pending} 条待同步`:""}${repair.diagnostic?`（${({payload:"传输校验",preview:"资料校验",apply:"写入核验","local-mismatch":"本地版本核验"})[repair.diagnostic]}未通过）`:""}。`:""}`);
        }
      }catch(error){
        const repair=repairStarted?null:await runScopedQueuedRepair(scoped).catch(()=>null);
        if(accountRuntime.current===scoped&&currentStorageScope()===scoped.scope){
          setSyncIssue(syncStatusUnavailable(error));
          if(repair?.done){setSyncRevision(n=>n+1);setReload(n=>n+1);setNotice(`演出资料已核验 ${repair.done} 条。`);}
        }
      }finally{running=false;syncInFlight.current=false;}
    };
    const online=()=>{lastAutoSyncAt.current=0;void check();};
    window.addEventListener("online",online);
    const visible=()=>{if(!document.hidden)void check();};
    document.addEventListener("visibilitychange",visible);
    window.addEventListener("focus",visible);
    const refreshTimer=window.setInterval(visible,60_000);
    void check();
    return ()=>{
      active=false;
      window.removeEventListener("online",online);
      document.removeEventListener("visibilitychange",visible);
      window.removeEventListener("focus",visible);
      window.clearInterval(refreshTimer);
    };
  },[runtimeReady,autoSyncEnabled,canEditAccount,cloudMode.mode,cloudMode.scope,
      syncBusy,snapshot.busy,editing,restoreBusy,exportBusy,localMutation,connectionReload]);
  const yearGroups=useMemo(()=>{
    const groups=new Map<string,EventRecord[]>();
    for(const row of active){
      const year=/^\d{4}/.test(row.date)?row.date.slice(0,4):"日期待补";
      groups.set(year,[...(groups.get(year)||[]),row]);
    }
    return [...groups.entries()];
  },[active]);
  const currentMapSettings=readSettings().map;
  const openMapModal=()=>setMapEditor({scope:actualScope,map:readSettings().map});
  const navButtons=navigation.map(label=><button type="button" key={label}
    aria-current={page===label?"page":undefined} onClick={()=>setPage(label)}>{label}</button>);
  return <WorkspaceShell
    brand={<><span className="v3-preview-brand"><BrandMark size={36} title="Live Memory 标识" /></span>
      <strong className="v3-preview-brand-name">Live Memory</strong>
      </>}
    navigation={navButtons}
    mobileNavigation={navButtons}
    navigationLayout="top"
    archivePage
    appearance="liquid"
    demoStatus={false}
    showStatusCenter={false}
    activity={{type:"idle"}}
    toolbar={<div className="v3-real-topbar">
      <div className="v3-real-context">
        <strong>{page==="档案"?"演出档案":page==="数据"?"数据与设置":page}</strong>
        {canEditLocal&&<small>本机档案</small>}</div>
      {accountScope&&<SyncInbox key={accountScope} issue={connection?.issue??syncIssue} revision={syncRevision} busy={syncBusy} blockedMedia={blockedMedia}
        ready={runtimeReady} connecting={!connection||connection.phase==="connecting"} reconnect={()=>reconnectCloud(true)} sync={safeSync}
        inspect={async(offset)=>{
          const scoped=accountRuntime.current;
          if(!scoped||scoped.scope!==currentStorageScope())throw Error("V3_ACCOUNT_SESSION_CHANGED");
          const report=await scoped.runtime.reviewPage(offset);
          if(accountRuntime.current!==scoped||scoped.scope!==currentStorageScope())throw Error("V3_ACCOUNT_SESSION_CHANGED");
          return report;
        }}
        proveMedia={async(item)=>{
          const scoped=accountRuntime.current;
          if(!scoped||scoped.scope!==currentStorageScope()||syncInFlight.current)throw Error("V3_ACCOUNT_SESSION_CHANGED");
          const result=await scoped.runtime.previewUnbasedMedia(item);
          if(accountRuntime.current!==scoped||scoped.scope!==currentStorageScope())throw Error("V3_ACCOUNT_SESSION_CHANGED");
          return result;
        }}
        mergeMedia={async(item,token)=>{
          const scoped=accountRuntime.current;
          if(!scoped||scoped.scope!==currentStorageScope()||syncInFlight.current)throw Error("V3_ACCOUNT_SESSION_CHANGED");
          syncInFlight.current=true;setSyncBusy(true);++statusGeneration.current;
          try{
            await scoped.runtime.mergeVerifiedUnbasedMedia(item,token);
            if(accountRuntime.current!==scoped||scoped.scope!==currentStorageScope())throw Error("V3_ACCOUNT_SESSION_CHANGED");
            setReload(n=>n+1);setSyncRevision(n=>n+1);
            try{
              const audit=await scoped.runtime.audit();
              if(accountRuntime.current===scoped&&scoped.scope===currentStorageScope())setSyncIssue(describeSyncAudit(audit));
            }catch(error){
              if(accountRuntime.current===scoped&&scoped.scope===currentStorageScope())setSyncIssue(syncStatusUnavailable(error));
            }
          }finally{syncInFlight.current=false;setSyncBusy(false);}
        }}
        choose={async(item,side)=>{
          const scoped=accountRuntime.current;
          if(!scoped||scoped.scope!==currentStorageScope()||syncInFlight.current||
            !item.localRevision||!item.remoteRevision||!["conflict","unbased-divergence"].includes(item.action))throw Error("V3_RECORD_REVIEW_STALE");
          syncInFlight.current=true;setSyncBusy(true);++statusGeneration.current;
          try{
            await scoped.runtime.resolveRecordConflict(item.id,side,item.localRevision,item.remoteRevision,item.evidence==="media"&&side==="cloud");
            if(accountRuntime.current!==scoped||scoped.scope!==currentStorageScope())throw Error("V3_ACCOUNT_SESSION_CHANGED");
            setReload(n=>n+1);setSyncRevision(n=>n+1);
            try{
              const audit=await scoped.runtime.audit();
              if(accountRuntime.current===scoped&&scoped.scope===currentStorageScope())setSyncIssue(describeSyncAudit(audit));
            }catch(error){
              // A failed subsequent read must not undo the reported committed choice.
              if(accountRuntime.current===scoped&&scoped.scope===currentStorageScope())setSyncIssue(syncStatusUnavailable(error));
            }
          }finally{syncInFlight.current=false;setSyncBusy(false);}
        }}/>}
      <div className="v3-real-topbar-stats"><b>{pageModel.records.length}<small>档案</small></b>
        <b>{pageModel.watchedCount}<small>已看</small></b>
        <b>{pageModel.cities.length}<small>城市</small></b></div>
      <div className="v3-real-topbar-actions" aria-label="档案操作">
        <TicketWatchEntry />
        {canEdit && <button className="v3-real-action-primary" type="button" onClick={()=>startEdit(null)}>
          {canEditLocal?"新增本机演出":"新增演出"}</button>}
        {canEditAccount && <button className="v3-real-sync-trigger" type="button" onClick={()=>void safeSync()} disabled={!runtimeReady||syncBusy||snapshot.busy}>
          {syncBusy?"同步中…":transferApproval?"确认同步":"同步"}</button>}
        {page!=="数据"&&<button className="v3-secondary-archive-action" type="button" onClick={()=>{setShareRecord(null);setShareGroup(null);setSharing(true);}}
          disabled={!shareCandidates.length}>制作分享图</button>}
        {page==="档案"&&canEdit&&<button className="v3-secondary-archive-action" type="button" onClick={()=>setImportOpen(true)}
          disabled={snapshot.busy||syncBusy||restoreBusy}>批量导入</button>}
        <button type="button" className="v3-refresh-archive" aria-label="刷新档案" title="刷新档案"
          disabled={snapshot.busy||syncBusy} onClick={()=>{setReload(n=>n+1);reconnectCloud(true);}}>
          <RefreshCw size={16} aria-hidden="true"/>
        </button>

        {page!=="数据"&&<details className="v3-real-more-tools" onKeyDown={e=>{
          if(e.key==="Escape"&&e.currentTarget.open){e.stopPropagation();e.currentTarget.open=false;e.currentTarget.querySelector("summary")?.focus();}
        }}>
          <summary aria-label="更多工具">更多</summary>
          <div className="v3-real-more-menu">
            <div className="v3-narrow-archive-actions">
              <button type="button" disabled={!shareCandidates.length} onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");setShareRecord(null);setShareGroup(null);setSharing(true);}}><Share2 size={15} aria-hidden="true"/> 制作分享图</button>
              {page==="档案"&&canEdit&&<button type="button" disabled={snapshot.busy||syncBusy||restoreBusy} onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");setImportOpen(true);}}><Upload size={15} aria-hidden="true"/> 批量导入</button>}
            </div>
            <button type="button" onClick={event=>{
              event.currentTarget.closest("details")?.removeAttribute("open");
              setPage("数据");
            }}><Settings size={15} aria-hidden="true"/> 数据与设置</button>
          </div>
        </details>}
      </div>
    </div>}
    overlay={mapEditor&&mapEditor.scope===actualScope
      ? <div className="v3-real-modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setMapEditor(null);}}>
          <section className="v3-real-modal v3-map-settings" role="dialog" aria-label="地图设置" aria-modal="true">
            <header>
              <div><h2>地图设置</h2></div>
              <button type="button" aria-label="关闭地图设置" onClick={()=>setMapEditor(null)}>×</button>
            </header>
            <div className="v3-map-settings-fields">
              <label>地图来源
                <select value={mapEditor.map.provider} onChange={e=>setMapEditor({...mapEditor,map:{...mapEditor.map,provider:e.target.value as AppSettings["map"]["provider"]}})}>
                  <option value="none">离线城市摘要（无需 API）</option>
                  <option value="amap">高德地图（推荐）</option>
                </select>
              </label>
              {mapEditor.map.provider==="amap"&&<>
                <label>高德 Web 端（JS API）Key
                  <input type="password" autoComplete="off" placeholder="粘贴高德 JS API Key" value={mapEditor.map.amapKey} onChange={e=>setMapEditor({...mapEditor,map:{...mapEditor.map,amapKey:e.target.value}})}/>
                </label>
                <label>安全密钥（jscode）
                  <input type="password" autoComplete="off" placeholder="高德 JS API 2.0 对应的安全密钥" value={mapEditor.map.amapSecurityCode} onChange={e=>setMapEditor({...mapEditor,map:{...mapEditor.map,amapSecurityCode:e.target.value}})}/>
                </label>
              </>}
              {mapEditor.map.provider==="amap"&&<p className="v3-map-settings-hint">仅用于个人配置。 <a href="https://lbs.amap.com/api/javascript-api-v2/prerequisites" target="_blank" rel="noreferrer">获取高德 Key</a></p>}
            </div>
            <footer>
              <button type="button" onClick={()=>setMapEditor(null)}>取消</button>
              <button type="button" className="v3-btn-primary" disabled={profilePending} onClick={()=>{
                if(currentStorageScope()!==mapEditor.scope)return;
                void saveSharedSettings({...readSettings(),map:mapEditor.map}).then(()=>{setMapEditor(null);setNotice("地图设置已保存。");}).catch(error=>{setMapEditor(null);setNotice(error instanceof Error?error.message:"地图设置保存失败");});
              }}>保存地图设置</button>
            </footer>
          </section>
        </div>
      : importOpen && canEdit
      ? <ImportDrawer
          onClose={()=>{
            setImportOpen(false);
            setReload(n=>n+1);
          }}
          onSave={saveImportedRecord}
          flash={message=>setNotice(message+" · 当前仅保存本机；云端同步需另行确认。")}/>
      : deleteCandidate
      ? <ConfirmDialog action={{
          title:"将演出移入回收站",message:"只标记删除此演出；不删除原图，保留版本冲突保护。",
          confirmLabel:"确认移入回收站",danger:true,
          onConfirm:()=>trashRecord(deleteCandidate),
        }} onClose={()=>setDeleteCandidate(null)}/>
      : zoomMedia
        ? <ImageZoom media={zoomMedia} onClose={()=>setZoomMedia(null)}/>
      : sharing
      ? <ShareStudio key={actualScope+":"+(shareGroup?.title||"archive")} experience="v3" initialHeadline={shareGroup?.scope===actualScope?shareGroup.title:undefined} records={shareGroup?records.filter(r=>shareGroup.scope===actualScope&&shareGroup.ids.includes(r.id)):shareRecord?records.filter(r=>r.id===shareRecord.id):shareCandidates} format={shareFormat} setFormat={setShareFormat}
          mapSettings={readSettings().map}
          onOpenMapSettings={()=>{
            setSharing(false);
            openMapModal();
          }}
          onClose={()=>{setSharing(false);setShareRecord(null);setShareGroup(null);}}/>
      : editing && editing.scope===actualScope && canEdit
      ? <RecordEditor record={editing.draft} cloudMediaSyncEnabled={false}
          onCancel={()=>setEditing(null)} onSave={saveLocalDraft}/>
      : selected
        ? <RecordDetail record={selected} receiptUrl={accountScope&&scopeHash.scope===accountScope&&selected.category==="concert"&&!selected.deletedAt?ledgerReceiptUrl(scopeHash.tag,selected.id):null} onClose={()=>setSelectedId(null)}
            onEdit={canEdit?startEdit:undefined}
            onDuplicate={canEdit?requestDuplicate:undefined}
            onTrash={canEdit?setDeleteCandidate:undefined}
            onShare={record=>{setShareGroup(null);setShareRecord(record);setSelectedId(null);setSharing(true);}}
            onZoom={setZoomMedia}
            recordSync={canEditAccount ? {
              inspectOnOpen:cloudPreview,
              inspect: async()=>{
                const scoped=accountRuntime.current;
                if(!scoped||scoped.scope!==currentStorageScope())throw Error("V3_ACCOUNT_SESSION_CHANGED");
                const review=await scoped.runtime.review(selected.id);
                if(scoped!==accountRuntime.current||scoped.scope!==currentStorageScope())throw Error("V3_ACCOUNT_SESSION_CHANGED");
                return review.items[0]??null;
              },
              accept: async(item)=>{
                const scoped=accountRuntime.current;
                if(!scoped||scoped.scope!==currentStorageScope()||syncInFlight.current||
                  item.id!==selected.id||!item.localRevision||!item.remoteRevision)throw Error("V3_RECORD_REVIEW_STALE");
                syncInFlight.current=true;
                try {
                  const outcome=await scoped.runtime.acceptRecordCloudVersion(item);
                  if(scoped!==accountRuntime.current||scoped.scope!==currentStorageScope())throw Error("V3_ACCOUNT_SESSION_CHANGED");
                  setReload(n=>n+1);
                  void scoped.runtime.audit().then(audit=>{
                    if(accountRuntime.current===scoped&&currentStorageScope()===scoped.scope)setSyncIssue(describeSyncAudit(audit));
                  }).catch(()=>{});
                  return outcome;
                }finally{syncInFlight.current=false;}
              },
            } : undefined}/>
        : undefined}
  >
    {canEdit && !snapshot.busy && !snapshot.error && <WatchPromotion cloudWriter={canEditAccount} onSave={async record=>{
      await insertArchiveRecord(record);
      localSaved();
      setNotice("已抢到，演出已加入档案。");
    }}/>}
    <div className="v3-feedback-stack">
      {cloudMode.error && access.mode==="account" && <div role="alert" className="v3-real-save-notice">{cloudMode.error}</div>}
      {notice && <div className="v3-real-save-notice" role="status">{notice}
        <button type="button" onClick={()=>setNotice("")} aria-label="关闭提示">×</button></div>}
    </div>
    {!validScope || snapshot.error ? <section className="v3-real-panel" role="alert">
      <h2>无法读取当前档案</h2><p>{snapshot.error||"当前未登录私有账号。"}</p>
      <button type="button" onClick={()=>setReload(n=>n+1)}>重新读取档案</button>
    </section> : snapshot.busy ? <section className="v3-real-panel" role="status">正在读取当前设备的档案快照…</section> :
    <>
      {page==="档案" && <>
        <div id="v3-real-archive-controls" className="v3-real-archive-controls">
          <ActionToolbar
            search={<ArchiveSearchEntry value={search} onChange={setSearch}/>}
            modes={archiveModes.map(item=><button type="button" key={item}
              aria-pressed={mode===item} onClick={()=>setMode(item)}>{item}</button>)}
            actions={<><button ref={filterTrigger} className="v3-filter-trigger" type="button" aria-label="筛选演出" aria-controls={advancedFilters?"v3-archive-filters":undefined} aria-expanded={advancedFilters} onClick={()=>setAdvancedFilters(v=>!v)}>筛选·排序{filterCount?` ${filterCount}`:""}</button><select className="v3-real-extra-views" aria-label="更多档案视图"
              value={collectionModes.includes(mode as CollectionMode)?mode:""}
              onChange={event=>{if(event.target.value)setMode(event.target.value as Mode)}}>
              <option value="">更多视图</option>
              {collectionModes.map(label=>
                <option key={label} value={label}>{label}</option>)}
            </select></>}/>
        {collectionModes.includes(mode as CollectionMode)&&<div className="v3-collection-toolbar-slot" ref={setCollectionToolbar}/>}
        <nav className="v3-view-library" aria-label="全部档案视图">
          {viewGroups.map(group=><div key={group.label}><span>{group.label}</span>{group.items.map(([label,Icon])=><button key={label} type="button" aria-pressed={mode===label} onClick={()=>setMode(label)}><Icon size={15}/>{label}</button>)}</div>)}
        </nav>
        <span className="v3-real-results" role="status">{filterApplied?<><span>筛选结果</span> <b>{active.length}</b> / {visibleModel.records.length} 场</>:<><span>全部演出</span> <b>{visibleModel.records.length}</b> 场</>}</span>
        {advancedFilters&&<div id="v3-archive-filters" className="v3-real-refine-bar v3-filter-panel" role="region" aria-label="档案筛选和排序"
          onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();closeArchiveFilters();}}}>
          <label>排序<select aria-label="档案排序" value={sortMode} onChange={e=>{
            const field=e.target.value as ArchiveSortField;
            setSortMode(field);setSortDirection(field==="city"||field==="artist"||field==="category"?"asc":"desc");
          }}>{Object.entries(sortLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
          <label>顺序<select aria-label="排序方向" value={sortDirection} onChange={e=>setSortDirection(e.target.value as ArchiveSortDirection)}>
            <option value="asc">升序</option><option value="desc">降序</option>
          </select></label>
          <label>城市<select aria-label="按城市筛选" value={filterCity}
            onChange={e=>setFilterCity(e.target.value)}>
            <option value="">全部城市</option>
            {facets.cities.map(city=><option key={city} value={city}>{city}</option>)}
          </select></label>
          <label>艺人<select aria-label="按艺人筛选" value={filterArtist} onChange={e=>setFilterArtist(e.target.value)}><option value="">全部艺人</option>{facets.artists.map(artist=><option key={artist.key} value={artist.key}>{artist.name}</option>)}</select></label>
          <label>类型<select aria-label="按类别筛选" value={filterCategory} onChange={e=>setFilterCategory(e.target.value)}><option value="">全部类型</option>{facets.categories.map(value=><option key={value} value={value}>{categoryLabels[value]}</option>)}</select></label>
          <label>状态<select aria-label="按观演状态筛选" value={filterStatus}
            onChange={e=>setFilterStatus(e.target.value as typeof filterStatus)}>
            <option value="all">全部状态</option><option value="watched">已看</option>
            <option value="planned">待看</option><option value="wish">想看</option>
          </select></label>
          <details className="v3-archive-extra-filters">
            <summary>更多条件{extraFilterCount?` · ${extraFilterCount}`:""}</summary>
            <div className="v3-archive-extra-grid">
          <label>年份<select aria-label="按年份筛选" value={filterYear}
            onChange={e=>setFilterYear(e.target.value)}>
            <option value="">全部年份</option>
            {facets.years.map(year=><option key={year} value={year}>{year}</option>)}
          </select></label>
          <label>起始日期<input type="date" aria-label="起始日期" value={filterFrom} max={filterTo||undefined} onChange={e=>{setFilterFrom(e.target.value);if(filterTo&&e.target.value>filterTo)setFilterTo(e.target.value);}}/></label>
          <label>结束日期<input type="date" aria-label="结束日期" value={filterTo} min={filterFrom||undefined} onChange={e=>{setFilterTo(e.target.value);if(filterFrom&&e.target.value&&e.target.value<filterFrom)setFilterFrom(e.target.value);}}/></label>
          <button type="button" className={favoritesOnly?"is-active":""}
            aria-pressed={favoritesOnly} onClick={()=>setFavoritesOnly(v=>!v)}>
            {favoritesOnly?"♥ 已收藏":"♡ 仅收藏"}</button>
          <label>标签<select aria-label="按标签筛选" value={filterTag} onChange={e=>setFilterTag(e.target.value)}><option value="">全部标签</option>{facets.tags.map(value=><option key={value}>{value}</option>)}</select></label>
            </div>
          </details>
          <div className="v3-archive-filter-actions">
            <button type="button" onClick={clearArchiveFilters}>重置</button>
            <button type="button" data-primary onClick={closeArchiveFilters}>完成</button>
          </div>
        </div>}
        {activeArchiveTags.some(Boolean)&&<div className="v3-active-archive-filters" role="group" aria-label="已选筛选与排序">
          {activeArchiveTags.map(tag=>tag&&<button key={tag.key} type="button" aria-label={"清除 "+tag.label} onClick={tag.clear}>{tag.label}<span aria-hidden="true">×</span></button>)}
        </div>}
          {(mode==="海报"||mode==="列表")&&<details className="v3-display-options v3-collection-display-menu v3-archive-display-menu" onKeyDown={e=>{if(e.key==="Escape"&&e.currentTarget.open){e.stopPropagation();e.currentTarget.open=false;e.currentTarget.querySelector("summary")?.focus();}}}><summary>布局{mode==="海报"&&<span className="v3-poster-size-wide">{sharedSettings.posterColumns} 列</span>}</summary><div className="v3-display-options-body v3-collection-display-panel" aria-label="档案布局设置">
          {mode==="海报"&&<><label className="v3-poster-size v3-poster-size-wide">每行<select aria-label="海报每行数量" disabled={profilePending} value={sharedSettings.posterColumns} onChange={e=>void saveSharedSettings({...readSettings(),posterColumns:Number(e.target.value)}).catch(error=>setNotice(error.message))}>
            {Array.from({length:11},(_,i)=>i+2).map(count=><option key={count} value={count}>{count} 张</option>)}
          </select></label><label className="v3-poster-size v3-poster-size-narrow">每行<select aria-label="窄屏每行海报数量" value={display.mobileColumns} onChange={e=>updateDisplay({mobileColumns:Number(e.target.value) as ArchiveDisplay["mobileColumns"]})}>{([1,2,3,4] as const).map(n=><option key={n} value={n}>{n} 张</option>)}</select></label></>}
            <label><input type="checkbox" checked={mode==="列表"?display.listTint:display.tint} onChange={e=>updateDisplay(mode==="列表"?{listTint:e.target.checked}:{tint:e.target.checked})}/>海报配色</label>
            <fieldset className="v3-card-fields">
              <legend>卡片信息</legend>
              {(Object.keys(archiveFieldLabels) as ArchiveField[]).map(field=><label key={field}>
                <input type="checkbox" checked={cardFields[mode==="列表"?"list":"poster"][field]}
                  onChange={e=>updateCardField(mode==="列表"?"list":"poster",field,e.target.checked)}/>
                <span>{archiveFieldLabels[field]}</span>
              </label>)}
            </fieldset>
            {mode==="海报"?<><label><input type="checkbox" checked={display.inset} onChange={e=>updateDisplay({inset:e.target.checked})}/>内嵌海报</label><label>比例<select value={display.ratio} onChange={e=>updateDisplay({ratio:Number(e.target.value)})}>{[[0,"自动"],[.5,"1:2"],[2/3,"2:3"],[.75,"3:4"],[.8,"4:5"],[1,"1:1"]].map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label></>:<label>列数<select aria-label="列表列数" value={display.listColumns} onChange={e=>updateDisplay({listColumns:e.target.value==="3"?3:e.target.value==="2"?2:e.target.value==="1"?1:"auto",listColumnsExplicit:true})}><option value="auto">自动</option><option value="1">1列</option><option value="2">2列</option><option value="3">3列</option></select></label>}
            <label>字号<select value={mode==="列表"?display.listCaptionSize:display.captionSize} onChange={e=>updateDisplay(mode==="列表"?{listCaptionSize:Number(e.target.value)}:{captionSize:Number(e.target.value)})}><option value={.85}>小</option><option value={1}>标准</option><option value={1.15}>大</option></select></label>
          </div></details>}
        </div>
        {!active.length?<div className="v3-real-panel v3-archive-empty"><h2>{filterApplied?"没有符合条件的记录":"尚无演出档案"}</h2>
          {(filterApplied||canEdit)&&<p>{filterApplied?"试试调整筛选条件。":"新增演出或批量导入。"}</p>}
          {filterApplied&&<button type="button" onClick={clearArchiveFilters}>显示全部档案</button>}</div>:
        collectionModes.includes(mode as CollectionMode)?
          <V3ArchiveCollections key={actualScope} toolbarHost={collectionToolbar} mode={mode as CollectionMode} records={active} themeEvidence={records} walletLayout={sharedSettings.workspacePreferences?.wallet} onWalletLayout={layout=>savePreferences({wallet:layout})}
            onConfirmTheme={canEdit?confirmTourTheme:undefined}
            onOpen={setSelectedId}
            onOpenMenu={(record,pos)=>openRecordMenu(record,pos.x,pos.y)}
            onEdit={canEdit?startEdit:undefined}
            onShare={record=>{setShareGroup(null);setShareRecord(record);setSelectedId(null);setSharing(true);}}
            onShareGroup={(rows,title)=>{setShareRecord(null);setShareGroup({scope:actualScope,ids:rows.map(r=>r.id),title});setSelectedId(null);setSharing(true);}}/>:
                mode==="海报"?<section key={mode} className="v3-real-panel v3-real-gallery-panel v3-view-enter" aria-label="全部演出">
          <div className="v3-real-poster-grid" data-display-tint={display.tint} data-display-inset={display.inset} style={{"--v3-poster-track-min":`max(72px, calc((100% - ${(sharedSettings.posterColumns-1)*8}px) / ${sharedSettings.posterColumns}))`,"--archive-columns":sharedSettings.posterColumns,"--archive-mobile-columns":display.mobileColumns,"--caption-scale":display.captionSize} as CSSProperties}>
            {active.map(record=><PosterCard key={record.id} record={record}
              onOpen={setSelectedId}
              onOpenMenu={(rec,pos)=>openRecordMenu(rec,pos.x,pos.y)}
              frameRatio={display.ratio||frameRatio} onNaturalRatio={measurePoster} fields={cardFields.poster} theme={captionThemes.get(record.id)}/>)}
          </div></section>:
        mode==="时间线"?<section className="v3-real-panel v3-real-chronicle">
          <header><h2>演出时间线</h2></header>
          {yearGroups.map(([year,rows])=><div className="v3-real-year-group" key={year}>
            <h3>{year}<small> · {rows.length} 场</small></h3>
            <div className="v3-real-timeline">
              {rows.map(row=><button type="button" key={row.id} data-v3-record-id={row.id} onClick={()=>setSelectedId(row.id)}>
                <time>{row.date.slice(5)||row.date}</time>
                <TimelineArt record={row}/>
                <span className="v3-timeline-copy"><strong>{row.title}</strong><small>{row.artists.join(" · ")}</small></span>
                <span className="v3-timeline-location">{[row.city,row.venue].filter(Boolean).join(" · ")}</span>
                <span className="v3-timeline-price">{typeof row.price==="number"?"¥"+row.price:""}</span>
              </button>)}
            </div>
          </div>)}
        </section>:
        <section className="v3-real-panel v3-real-index-panel" aria-label="演出索引">
          <div className="v3-real-index-list" data-display-tint={display.listTint} data-list-columns={display.listColumns} style={{"--list-columns":display.listColumns==="auto"?1:display.listColumns,"--caption-scale":display.listCaptionSize} as CSSProperties}>
            {active.map(record=><RecordIndexCard key={record.id} record={record}
              onOpen={setSelectedId}
              onOpenMenu={(rec,pos)=>openRecordMenu(rec,pos.x,pos.y)}
              frameRatio={2/3} fields={cardFields.list} theme={captionThemes.get(record.id)}/>)}
          </div>
        </section>}
      </>}
      {page==="统计" && <RealStatistics data={pageModel} facets={facets} selection={insightSelection.stats} onChange={s=>changeInsightSelection("stats",s)}/>}
      {page==="数据" && <div className="v3-settings-room" aria-label="数据与设置">
        <header className="settings-room-title"><h1 ref={settingsHeading} tabIndex={-1}>数据与设置</h1><button type="button" onClick={()=>setPage("档案")}>返回档案</button></header>

        <section className="settings-chapter" aria-labelledby="settings-data-title">
          <h2 id="settings-data-title">档案管理</h2>
          <div className="settings-ledger">
            {canEdit && <section className="settings-entry" aria-label="完整备份恢复">
              <h3>档案备份</h3>
              <div className="settings-actions">
                <label className="settings-file-action"><Upload size={15} aria-hidden="true"/><span>{restoreBusy?"正在校验…":"导入完整备份"}</span>
                  <input type="file" accept=".json,application/json" aria-label="选择原图完整备份" disabled={restoreBusy} onChange={event=>void inspectRestore(event.currentTarget.files?.[0])}/>
                </label>
                <button type="button" onClick={()=>void exportVerifiedLocalBackup()} disabled={exportBusy||restoreBusy||snapshot.busy||syncBusy}>
                  {exportBusy?"正在导出…":"导出完整备份"}</button>
              </div>
              {restorePreview&&restorePreview.scope===actualScope&&<div className="settings-form settings-restore-review" aria-live="polite">
                <strong>{restorePreview.name}</strong><span>{restorePreview.records} 条演出 · {restorePreview.assets} 份原图</span>
                <p>只补齐缺失档案，不覆盖已有记录。</p>
                <div className="settings-actions"><button type="button" disabled={restoreBusy} onClick={()=>void confirmRestore()}>{restoreBusy?"校验与恢复中…":"确认安全恢复到本机"}</button><button type="button" disabled={restoreBusy} onClick={()=>setRestorePreview(null)}>取消</button></div>
              </div>}
            </section>}
            <section className="settings-entry" aria-label="回收站"><div className="settings-row"><h3>回收站</h3><span className="settings-value">{records.filter(row=>row.deletedAt).length} 条</span></div>
              {records.some(row=>row.deletedAt)?<ul className="settings-recycle">{records.filter(row=>row.deletedAt).map(row=><li key={row.id}>
                <div><strong>{row.title}</strong><small>{row.date}{row.city?" · "+row.city:""}</small></div>
                <button type="button" disabled={!canEdit||syncBusy} onClick={()=>void restoreTrashedRecord(row)}>恢复档案</button>
              </li>)}</ul>:null}
            </section>
            {access.mode==="account"&&validScope&&<section className="settings-entry settings-wide">
              <button type="button" className="settings-expand" aria-expanded={showLegacyDiagnostics} onClick={()=>setShowLegacyDiagnostics(open=>!open)}>
                <strong>同步与版本记录</strong><span>{showLegacyDiagnostics?"收起":"查看记录"}</span></button>
              {showLegacyDiagnostics&&<div className="v3-advanced-body">
                <V3MigrationPanel settings={readSettings()} records={records}
                    personalConnected={hasPersonalCloudConnection(readSettings())} secureAccount={canEditAccount} onRecordsChanged={()=>{setReload(n=>n+1);const scoped=accountRuntime.current;void scoped?.runtime.audit().then(audit=>{if(accountRuntime.current===scoped&&currentStorageScope()===scoped.scope)setSyncIssue(describeSyncAudit(audit));}).catch(()=>{});}}/>
              </div>}
            </section>}
          </div>
        </section>

        <section className="settings-chapter" aria-labelledby="settings-display-title">
          <h2 id="settings-display-title">显示偏好</h2>
          <div className="settings-ledger">
            {!profilePending&&<ArchiveViewSettings key={actualScope} settings={sharedSettings} onSave={saveSharedSettings}/>}
            <section className="settings-entry"><h3>外观</h3><div className="settings-choice" role="group" aria-label="外观模式">
            {(["system","light","dark"] as AppearanceMode[]).map(opt=><button key={opt} type="button" aria-pressed={appearance===opt} disabled={profilePending} onClick={()=>changeAppearance(opt)}>{opt==="system"?"跟随系统":opt==="light"?"浅色":"深色"}</button>)}</div></section>
            <section className="settings-entry"><div className="settings-row"><div><h3>城市地图</h3><p>{currentMapSettings.provider==="amap"&&currentMapSettings.amapKey.trim()?"高德地图已配置":"使用离线视图"}</p></div><button type="button" onClick={openMapModal}><MapIcon size={15}/> 地图设置</button></div></section>
            {access.mode==="device"&&<section className="settings-entry"><div className="settings-row"><h3>工作台布局</h3><button type="button" onClick={backToV2}>切换紧凑工作台</button></div></section>}
          </div>
        </section>

        <section className="settings-chapter" aria-labelledby="settings-account-title">
          <h2 id="settings-account-title">{access.mode==="device"?"本机资料":"账号与连接"}</h2>
          <div className="settings-ledger">
            {profileUnsynced&&<section className="settings-entry settings-wide settings-row"><SemanticLabel tone="attention">设置尚未上传</SemanticLabel><button type="button" disabled={profilePending} onClick={()=>void saveSharedSettings(readSettings()).catch(error=>setNotice(error.message))}>重试设置同步</button></section>}
            {profilePending?<p role="status">正在同步账号设置…</p>:<AccountSettingsCard key={actualScope} settings={sharedSettings} deviceOnly={access.mode==="device"} onSave={saveSharedSettings} onExit={access.signOutAndReturn}/>}
            {canEditAccount&&<section className="settings-entry"><div className="settings-row"><div><h3>联网自动同步</h3><p>{autoSyncEnabled?"已开启":"已关闭"}</p></div><button type="button" disabled={profilePending} onClick={toggleAutoSync}>{autoSyncEnabled?"关闭联网自动同步":"开启联网自动同步"}</button></div></section>}
          </div>
        </section>

        <section className="settings-chapter" aria-labelledby="settings-tools-title"><h2 id="settings-tools-title">跨端工具</h2><div className="settings-ledger">
          <section className="settings-entry"><h3>安卓演出提醒</h3><div className="settings-actions"><button type="button" disabled={!canEdit||snapshot.busy||syncBusy} onClick={()=>void exportAndroidConcertReminders()}>导出安卓提醒</button></div></section>
          <section className="settings-entry"><h3>关联应用</h3><div className="settings-links"><a href="https://qiledger.pages.dev/" target="_blank" rel="noopener noreferrer">Qi-Ledger <ExternalLink size={13}/></a><a href="https://qihub.pages.dev/" target="_blank" rel="noopener noreferrer">QiHub 工作台 <ExternalLink size={13}/></a></div></section>

          {canEditAccount&&<ConcertMediaRepairCard key={actualScope+":"+noteRepairSession.epoch}
            disabled={syncBusy||snapshot.busy}
            preview={async raw=>{
              const scoped=accountRuntime.current;
              if(!canEditAccount||!scoped||scoped.scope!==currentStorageScope()||syncInFlight.current)throw Error("V3_ACCOUNT_SESSION_CHANGED");
              return scoped.runtime.previewConcertMediaRepair(raw);
            }}
            apply={async plan=>{
              const scoped=accountRuntime.current;
              if(!canEditAccount||!scoped||scoped.scope!==currentStorageScope()||syncInFlight.current)throw Error("V3_ACCOUNT_SESSION_CHANGED");
              syncInFlight.current=true;
              try{return await scoped.runtime.applyConcertMediaRepair(plan);}
              finally{syncInFlight.current=false;if(scoped===accountRuntime.current&&scoped.scope===currentStorageScope())setReload(n=>n+1);}
            }}/>}
          {canEditAccount&&<TitleCleanupCard key={actualScope+":"+noteRepairSession.epoch}
            disabled={syncBusy||snapshot.busy}
            preview={async()=>{
              const scoped=accountRuntime.current;
              if(!canEditAccount||!scoped||scoped.scope!==currentStorageScope()||syncInFlight.current)throw Error("V3_ACCOUNT_SESSION_CHANGED");
              return scoped.runtime.previewTitleCleanup();
            }}
            apply={async plan=>{
              const scoped=accountRuntime.current;
              if(!canEditAccount||!scoped||scoped.scope!==currentStorageScope()||syncInFlight.current)throw Error("V3_ACCOUNT_SESSION_CHANGED");
              syncInFlight.current=true;
              try{return await scoped.runtime.applyTitleCleanup(plan);}
              finally{syncInFlight.current=false;if(scoped===accountRuntime.current&&scoped.scope===currentStorageScope())setReload(n=>n+1);}
            }}/>}
          {canEditAccount&&<details className="settings-entry settings-disclosure" open={noteRepairSession.getSnapshot().open}
            onToggle={event=>{if(event.currentTarget.isConnected)noteRepairSession.update({open:event.currentTarget.open});}}><summary><strong>历史导入备注</strong><span>管理</span></summary>
            <FestivalNoteRepairCard key={actualScope+":"+noteRepairSession.epoch} session={noteRepairSession}
                disabled={syncBusy||snapshot.busy}
                preview={async()=>{
                  const scoped=accountRuntime.current;
                  if(!canEditAccount||!scoped||scoped.scope!==currentStorageScope()||syncInFlight.current)throw Error("请等待本轮同步完成或重新登录。");
                  const result=await scoped.runtime.previewFestivalNoteRepair();
                  if(scoped!==accountRuntime.current||scoped.scope!==currentStorageScope())throw Error("V3_ACCOUNT_SESSION_CHANGED");
                  return result;
                }}
                apply={async approved=>{
                  const scoped=accountRuntime.current;
                  if(!canEditAccount||!scoped||scoped.scope!==currentStorageScope()||syncInFlight.current)throw Error("请等待本轮同步完成或重新登录。");
                  syncInFlight.current=true;
                  try{
                    return await scoped.runtime.applyFestivalNoteRepair(approved);
                  }finally{
                    syncInFlight.current=false;
                    if(scoped===accountRuntime.current&&scoped.scope===currentStorageScope())setReload(n=>n+1);
                  }
                }}/>
          </details>}
        </div></section>
      </div>}

      {page==="城市" && <FilteredCityWorkspace data={pageModel} facets={facets} selection={insightSelection.city}
        onChange={s=>changeInsightSelection("city",s)} mapRevision={mapRevision} mapSettings={readSettings().map}
        onMap={openMapModal} onOpen={record=>setSelectedId(record.id)}/>}

      {cardMenu && (
        <div
          className="v3-record-context-menu"
          role="menu"
          aria-label={`${cardMenu.record.title} 操作菜单`}
          style={{ left: cardMenu.x, top: cardMenu.y }}
          onContextMenu={event => event.preventDefault()}
        >
          <header>
            <strong>{cardMenu.record.title}</strong>
            <span>{cardMenu.record.date || "日期待补"} · {cardMenu.record.city || cardMenu.record.venue || "演出档案"}</span>
          </header>
          <button role="menuitem" type="button" onClick={() => { const r = cardMenu.record; setCardMenu(null); setSelectedId(r.id); }}>
            <Eye size={16} aria-hidden="true" /> 查看详情
          </button>
          {canEditAccount&&<CardCloudReviewAction onOpen={()=>{setSelection({id:cardMenu.record.id,cloudPreview:true});setCardMenu(null);}}/>}
          {canEdit && (
            <button role="menuitem" type="button" onClick={() => { const r = cardMenu.record; setCardMenu(null); startEdit(r); }}>
              <Pencil size={16} aria-hidden="true" /> 编辑档案
            </button>
          )}
          <button role="menuitem" type="button" onClick={() => { const r = cardMenu.record; setCardMenu(null); setShareGroup(null); setShareRecord(r); setSelectedId(null); setSharing(true); }}>
            <Share2 size={16} aria-hidden="true" /> 制作分享图
          </button>
          {canEdit && (
            <button role="menuitem" type="button" onClick={() => { const r = cardMenu.record; setCardMenu(null); requestDuplicate(r); }}>
              <Copy size={16} aria-hidden="true" /> 复制为下一场
            </button>
          )}
          {canEdit && (
            <button className="is-danger" role="menuitem" type="button" onClick={() => { const r = cardMenu.record; setCardMenu(null); setDeleteCandidate(r); }}>
              <Trash2 size={16} aria-hidden="true" /> 移入回收站
            </button>
          )}
        </div>
      )}
    </>}
  </WorkspaceShell>;
}



function syncStatusUnavailable(error?: unknown,phase?: SyncPhase): SyncStatusMessage {
  if(!navigator.onLine)return {label:"网络未连接",detail:"联网后可继续同步。"};
  const code=error instanceof Error?error.name+": "+error.message:"";
  if(/SESSION_CHANGED|USER.*SWITCH|ACCOUNT.*CHANGED|SIGN IN|NOT.AUTHENTICATED|JWT/i.test(code))
    return {label:"账号需核验",detail:"网页未能确认当前账号会话。确认网页登录状态后再同步。（S1）"};
  if(/failed to fetch|network|load failed|timeout/i.test(code))
    return {label:"连接中断",detail:"网页未能完成向云端的请求。本机档案仍保留。（S2）"};
  if(/V3_REMOTE_INVENTORY_CHANGED/.test(code))
    return {label:"待同步",detail:"云端档案正在更新，稍后重新检查。"};
  if(/V3_REMOTE_INVENTORY_INCOMPLETE/.test(code))
    return {label:"云端清单未读全",detail:"本次未收到完整的演出清单。请重新同步，本机已有的演出仍保留。"};
  if(/MEDIA_(SIGNING|DOWNLOAD|CACHE|INVALID_PATH)|OFFLINE_CACHE_UNAVAILABLE/.test(code))
    return {label:"图片待核验",detail:"部分图片未能读取，网页保留了原档案。"};
  if(/WRITER_NOT_ACTIVE|SERVER_CUTOVER_NOT_ACTIVE/.test(code))
    return {label:"同步暂不可用",detail:"当前账号的云端写入版本未通过检查。"};
  if(/IndexedDB|ledger|transaction|QuotaExceeded/i.test(code))
    return {label:"同步未完成",detail:"浏览器未能保存本次同步，请重试。无需清除网页数据。"};
  if(/V3 cloud operation failed|AMBIGUOUS_SNAPSHOT|server record|remote list/i.test(code))
    return {label:"云端档案核验失败",detail:"网页未能确认云端档案版本，暂未合并。（S3）"};
  const phases:Record<SyncPhase,string>={
    account:"账号核验（S-A）", "ledger-read":"读取上次同步记录（S-LR）",
    read:"读取档案（S-R）", compare:"比较档案版本（S-C）",
    upload:"上传本机改动（S-U）", download:"接收云端改动（S-D）",
    "ledger-write":"保存同步记录（S-LW）",
  };
  return {label:"同步未完成",detail:phase
    ? "同步中断于"+phases[phase]+"。"
    : "连接初始化未完成（S-I）。"};
}
