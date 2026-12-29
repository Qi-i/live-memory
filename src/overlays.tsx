import { observeOverlayMedia } from "./ui/observeOverlayMedia";
import { mediaScopeVersion, peekResolvedMediaSource, resolveMediaSource, useCachedMediaSrc } from "./mediaCache";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Heart,
  ImagePlus,
  Loader2,
  Pencil,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { FormEvent, ReactNode, useEffect, useId, useRef, useState } from "react";
import type {
  EventCategory,
  EventRecord,
  EventStatus,
  ImportDraft,
  MediaAsset,
  MediaKind,
} from "./domain";
import {
  categoryLabels,
  createId,
  normalizeStatus,
  effectiveStatus,
  formatDateCn,
  mediaByKind,
  mediaKindLabels,
  primaryMedia,
  sourceLabels,
  splitTextList,
  statusLabels,
} from "./domain";
import { createDraftsFromText } from "./importers";
import { PlatformLogo, PurchaseSelect, TicketChoices, type TicketOptions } from "./TicketPlatform";
import { fileToMedia, makeMedia, nowIso } from "./media";
import { recognizeTicketScreenshot } from "./ocr";
import type { SyncConflict } from "./supabase";
import { resolveAllConflicts, resolveSyncConflict } from "./supabase";
import type { AppSettings } from "./domain";
import { useDialogBehavior } from "./ui/useDialogBehavior";
import { editorSignature, validateEditorRecord } from "./ui/editorModel";

function mediaTombstonesAfterRemoval(
  existing: EventRecord["mediaTombstones"],
  removed: MediaAsset[],
) {
  const removedAt = nowIso();
  const byId = new Map((existing || []).map((item) => [item.id, item]));
  for (const asset of removed) {
    const previous = byId.get(asset.id);
    if (!previous || removedAt > previous.deletedAt) {
      byId.set(asset.id, {
        id: asset.id,
        storagePath: asset.storagePath,
        deletedAt: removedAt,
      });
    }
  }
  return Array.from(byId.values());
}

export interface ConfirmAction {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

export function DetailDrawer({
  record,
  onClose,
  onEdit,
  onDelete,
  onShare,
  onZoom,
  onSave,
}: {
  record: EventRecord;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onShare: () => void;
  onZoom: (media: MediaAsset) => void;
  onSave: (record: EventRecord) => Promise<unknown>;
}) {
  const modalRef = useDialogBehavior({ onClose, focusSelector: 'button[aria-label="关闭"]' });
  const titleId = useId();
  const poster = primaryMedia(record);
  const tickets = mediaByKind(record, "ticket");
  const seatMaps = mediaByKind(record, "seatMap");
  const photos = mediaByKind(record, "livePhoto");
  return (
    <div ref={modalRef} className="overlay-backdrop" role="presentation" onClick={onClose}>
      <aside className="record-detail-v2" role="dialog" aria-labelledby={titleId} aria-modal="true" onClick={(event) => event.stopPropagation()}>
        <header className="overlay-header-v2">
          <button type="button" aria-label="关闭" onClick={onClose}><X /></button>
          <div>
            <button type="button" title={record.favorite ? "取消收藏" : "收藏"} onClick={() => void onSave({ ...record, favorite: !record.favorite })}><Heart className={record.favorite ? "is-filled" : ""} /></button>
            <button type="button" title="生成单场纪念分享图" aria-label="生成单场纪念分享图" onClick={onShare}><Share2 /></button>
            <button type="button" title="编辑" onClick={onEdit}><Pencil /></button>
            <button className="is-danger" type="button" title="删除" onClick={onDelete}><Trash2 /></button>
          </div>
        </header>

        <section className="detail-hero-v2">
          <button className="detail-cover-v2" type="button" disabled={!poster} aria-label={poster?"查看海报原图":"暂无海报"} onClick={() => poster && onZoom(poster)}><OverlayMedia priority media={poster} alt={record.title} fallback={<ImagePlus />} /></button>
          <div className="detail-copy-v2">
            <span>{categoryLabels[record.category]} · {statusLabels[effectiveStatus(record)]}</span>
            <h2 id={titleId}>{record.title || "演出详情"}</h2>
            <p>{record.artists.join(" / ") || "艺人待补"}</p>
            <div className="detail-facts-v2">
              <Info label="日期" value={formatDateCn(record.date, record.time)} />
              <Info label="场馆" value={`${record.city || "城市待补"} · ${record.venue || "场馆待补"}`} />
              <Info label="票价" value={record.price != null ? `¥${record.price}` : record.publicPriceRange || "票价待补"} />
              <Info label="座位" value={record.seat || "座位待补"} />
              <Info label="同行" value={record.companions.join(" / ") || "未记录"} />
              <Info label="购买平台" value={<><PlatformLogo channel={record.sourceChannel}/>{sourceLabels[record.sourceChannel]}</>} />
            </div>
            {record.sourceUrl && <a className="detail-source-v2" href={record.sourceUrl} target="_blank" rel="noreferrer"><ExternalLink />打开来源页</a>}
          </div>
        </section>

        <MediaSection title="票根" items={tickets} onZoom={onZoom} />
        <MediaSection title="座位图" items={seatMaps} onZoom={onZoom} />
        <MediaSection title="现场精选" items={photos} onZoom={onZoom} />

        {Boolean(record.note || record.tags.length || record.setlist.length) && <section className="detail-text-v2">
          <header><h3>现场记录</h3></header>
          {record.tags.length > 0 && <div>{record.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>}
          {record.note && <p>{record.note}</p>}
          {record.setlist.length > 0 && <ol>{record.setlist.map((song) => <li key={song}>{song}</li>)}</ol>}
        </section>}
      </aside>
    </div>
  );
}

function MediaSection({ title, items, onZoom }: { title: string; items: MediaAsset[]; onZoom: (media: MediaAsset) => void }) {
  if (!items.length) return null;
  return <section className="detail-media-v2"><header><span>{title}</span><strong>{items.length}</strong></header><div>{items.map((item) => <button key={item.id} aria-label={`查看${item.title || title}原图`} type="button" onClick={() => onZoom(item)}><OverlayMedia media={item} alt={item.title || title} /></button>)}</div></section>;
}

type MediaProcessState = "idle" | "processing" | "ready" | "error";

export function RecordEditor({
  record,
  initialOptions,
  metadataOnly = false,
  onCancel,
  onSave,
  cloudMediaSyncEnabled = false,
}: {
  record: EventRecord;
  initialOptions?: TicketOptions;
  metadataOnly?: boolean;
  onCancel: () => void;
  onSave: (record: EventRecord) => Promise<unknown>;
  cloudMediaSyncEnabled?: boolean;
}) {
  const [draft, setDraft] = useState(() => ({ ...record, status: effectiveStatus(record) }));
  const [saving, setSaving] = useState(false);
  const [options, setOptions] = useState(initialOptions);
  const [mediaStates, setMediaStates] = useState<Partial<Record<MediaKind, MediaProcessState>>>({});
  const [mediaErrors, setMediaErrors] = useState<Partial<Record<MediaKind, string>>>({});
  const [recognizing, setRecognizing] = useState(false);
  const [recognitionStatus, setRecognitionStatus] = useState("");
  const [saveError, setSaveError] = useState("");
  const [discardOpen, setDiscardOpen] = useState(false);
  useEffect(() => {
    setDraft({ ...record, status: effectiveStatus(record) });
    setOptions(initialOptions);
    setMediaStates({});
    setMediaErrors({});
    setRecognitionStatus("");
    setSaveError("");
    setDiscardOpen(false);
  }, [record]);

  async function addFiles(kind: MediaKind, files: File[]) {
    if (!files.length) return;
    setMediaStates((current) => ({ ...current, [kind]: "processing" }));
    setMediaErrors((current) => ({ ...current, [kind]: "" }));
    try {
      const media = await Promise.all(files.map((file) => fileToMedia(draft.id, kind, file)));
      setDraft((current) => {
        const replacesExisting = kind === "poster" || kind === "ticket" || kind === "seatMap";
        const removed = replacesExisting ? current.media.filter((item) => item.kind === kind) : [];
        return {
          ...current,
          media: replacesExisting
            ? current.media.filter((item) => item.kind !== kind).concat(media)
            : current.media.concat(media),
          mediaTombstones: removed.length
            ? mediaTombstonesAfterRemoval(current.mediaTombstones, removed)
            : current.mediaTombstones,
        };
      });
      setMediaStates((current) => ({ ...current, [kind]: "ready" }));
    } catch (error) {
      setMediaStates((current) => ({ ...current, [kind]: "error" }));
      setMediaErrors((current) => ({ ...current, [kind]: error instanceof Error ? error.message : "图片处理失败" }));
    }
  }

  function removeMedia(id: string) {
    setDraft((current) => {
      const removed = current.media.filter((item) => item.id === id);
      return {
        ...current,
        media: current.media.filter((item) => item.id !== id),
        mediaTombstones: removed.length
          ? mediaTombstonesAfterRemoval(current.mediaTombstones, removed)
          : current.mediaTombstones,
      };
    });
  }

  function applyRecognizedDraft(imported: ImportDraft) {
    setOptions(imported);
    setDraft((current) => mergeImportDraftIntoRecord(current, imported));
    if (imported.importConfidence >= 0.4) {
      setRecognitionStatus(`识别完成 · ${sourceLabels[imported.sourceChannel]} · 置信度 ${Math.round(imported.importConfidence * 100)}%`);
    } else if (imported.posterUrl) {
      setRecognitionStatus("已获取海报，页面其他字段受平台限制，请手动核对");
    } else {
      setRecognitionStatus("链接已保存，但暂未读取到足够的演出信息");
    }
  }

  async function recognizeSourceLink() {
    if (!draft.sourceUrl?.trim()) return;
    setRecognizing(true);
    setRecognitionStatus("正在读取票务页面…");
    try {
      const imported = (await createDraftsFromText(draft.sourceUrl.trim()))[0];
      if (!imported) throw new Error("没有识别到演出信息");
      applyRecognizedDraft(imported);
    } catch (error) {
      setRecognitionStatus(error instanceof Error ? error.message : "链接识别失败");
    } finally {
      setRecognizing(false);
    }
  }

  async function recognizeScreenshot(file?: File) {
    if (!file) return;
    setRecognizing(true);
    setRecognitionStatus("正在准备截图识别…");
    try {
      const recognized = await recognizeTicketScreenshot(file, (progress, status) => {
        setRecognitionStatus(`${status} ${Math.round(progress * 100)}%`);
      });
      const imported = (await createDraftsFromText(recognized))[0];
      if (!imported) throw new Error("截图中没有识别到演出信息");
      applyRecognizedDraft(imported);
    } catch (error) {
      setRecognitionStatus(error instanceof Error ? error.message : "截图识别失败");
    } finally {
      setRecognizing(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (Object.values(mediaStates).some((state) => state === "processing")) return;
    const validationError = validateEditorRecord(draft);
    if (validationError) { setSaveError(validationError); return; }
    setSaving(true);
    setSaveError("");
    try {
      await onSave({ ...draft, lineup: draft.artists.map((name) => ({ name, role: "artist" })), updatedAt: nowIso() });
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : "保存失败，请检查本地存储或同步状态");
    } finally {
      setSaving(false);
    }
  }

  const mediaFor = (kind: MediaKind) => draft.media.filter((item) => item.kind === kind);
  const mediaBusy = Object.values(mediaStates).some((state) => state === "processing");
  const isDirty = editorSignature(draft) !== editorSignature({ ...record, status: effectiveStatus(record) });
  const requestClose = () => {
    if (saving || mediaBusy || recognizing) return;
    if (isDirty) setDiscardOpen(true);
    else onCancel();
  };
  const editorRef = useDialogBehavior({ onClose: requestClose, allowEscape: !saving && !mediaBusy && !recognizing, focusSelector: 'input[required]' });
  const jumpTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <>
    <div ref={editorRef} className="overlay-backdrop editor-backdrop-v2">
      <form className="record-editor-v2" role="dialog" aria-label={record.title ? "编辑演出" : "新增演出"} aria-modal="true" onSubmit={submit}>
        <header className="editor-header-v2"><div><span>LIVE MEMORY / RECORD STUDIO</span><h2>{record.title ? "编辑演出档案" : "记录一场新现场"}</h2><small>{isDirty ? "● 修改尚未保存" : "所有内容保存在你的私人档案中"}</small></div><button type="button" aria-label="关闭" onClick={requestClose}><X /></button></header>
        <nav className="editor-chapters-v3" aria-label="编辑表单分区">
          <button type="button" onClick={() => jumpTo("editor-about")}>01 <span>演出信息</span></button>
          <button type="button" onClick={() => jumpTo("editor-ticket")}>02 <span>票务与同行</span></button>
          {!metadataOnly && <button type="button" onClick={() => jumpTo("editor-media")}>03 <span>影像档案</span></button>}
          <button type="button" onClick={() => jumpTo("editor-memory")}>04 <span>现场回忆</span></button>
        </nav>
        <div className="editor-grid-v2">
          <EditorSection id="editor-about" number="01" title="演出信息" description="先记录这场演出的基本信息；后续都可以修改。">
          <EditorField className="is-wide" label="演出名称"><input required value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></EditorField>
          <EditorField className="is-wide" label="艺人 / 阵容"><input value={draft.artists.join(" / ")} onChange={(event) => setDraft({ ...draft, artists: splitTextList(event.target.value) })} placeholder="多个用 / 或 、 分隔" /></EditorField>
          <EditorField label="类型"><select value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value as EventCategory })}>{Object.entries(categoryLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></EditorField>
          <EditorField label="状态"><select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as EventStatus })}>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></EditorField>
          <TicketChoices options={options} value={draft}
            onSession={session => setDraft({ ...draft, ...session, status: normalizeStatus(undefined,session.date) })}
            onPrice={price => setDraft({ ...draft, price })} />
          <EditorField label="日期"><input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></EditorField>
          <EditorField label="时间"><input type="time" value={draft.time || ""} onChange={(event) => setDraft({ ...draft, time: event.target.value })} /></EditorField>
          <EditorField label="城市"><input value={draft.city} onChange={(event) => setDraft({ ...draft, city: event.target.value })} /></EditorField>
          <EditorField label="场馆"><input value={draft.venue} onChange={(event) => setDraft({ ...draft, venue: event.target.value })} /></EditorField>
          </EditorSection>
          <EditorSection id="editor-ticket" number="02" title="票务与同行" description="票价、座位与同行人仅存在于你的私人档案，分享图默认隐藏。">
          <PurchaseSelect value={draft.sourceChannel} onChange={sourceChannel => setDraft({ ...draft, sourceChannel })} />
          <EditorField label="票价"><input type="number" min="0" step="0.01" value={draft.price ?? ""} onChange={(event) => setDraft({ ...draft, price: event.target.value ? Number(event.target.value) : null })} /></EditorField>
          <EditorField label="公开票价"><input value={draft.publicPriceRange || ""} onChange={(event) => setDraft({ ...draft, publicPriceRange: event.target.value })} /></EditorField>
          <EditorField className="is-wide" label="座位"><input value={draft.seat || ""} onChange={(event) => setDraft({ ...draft, seat: event.target.value })} /></EditorField>
          <EditorField className="is-wide" label="同行人"><input value={draft.companions.join(" / ")} onChange={(event) => setDraft({ ...draft, companions: splitTextList(event.target.value) })} /></EditorField>
          <EditorField className="is-wide" label="票务链接 / 来源" asGroup>
            <div className="editor-source-import-v2">
              <input value={draft.sourceUrl || ""} onChange={(event) => setDraft({ ...draft, sourceUrl: event.target.value })} placeholder="粘贴大麦、纷玩岛或票星球演出链接" />
              {!metadataOnly && <button className="button ghost" type="button" disabled={recognizing || !draft.sourceUrl?.trim()} onClick={() => void recognizeSourceLink()}>{recognizing ? <Loader2 className="spin" /> : <Sparkles />}识别链接</button>}
              {!metadataOnly && <label className="button ghost"><ImagePlus />海报 / 截图识别<input type="file" accept="image/*" onChange={(event) => void recognizeScreenshot(event.target.files?.[0])} /></label>}
            </div>
            {recognitionStatus && <small className="editor-recognition-status-v2">{recognitionStatus}</small>}
          </EditorField>

          </EditorSection>
{!metadataOnly && <EditorSection id="editor-media" number="03" title="影像档案" description="上传海报、票根、座位图与现场照片；支持本地保存。">
          <div className="media-upload-grid-v2 is-wide">
            <MediaEditorCard label="主海报" kind="poster" items={mediaFor("poster")} state={mediaStates.poster} error={mediaErrors.poster} cloudMediaSyncEnabled={cloudMediaSyncEnabled} onFiles={addFiles} onRemove={removeMedia} />
            <MediaEditorCard label="电子票根" kind="ticket" items={mediaFor("ticket")} state={mediaStates.ticket} error={mediaErrors.ticket} cloudMediaSyncEnabled={cloudMediaSyncEnabled} onFiles={addFiles} onRemove={removeMedia} />
            <MediaEditorCard label="座位图" kind="seatMap" items={mediaFor("seatMap")} state={mediaStates.seatMap} error={mediaErrors.seatMap} cloudMediaSyncEnabled={cloudMediaSyncEnabled} onFiles={addFiles} onRemove={removeMedia} />
            <MediaEditorCard label="现场精选" kind="livePhoto" items={mediaFor("livePhoto")} state={mediaStates.livePhoto} error={mediaErrors.livePhoto} cloudMediaSyncEnabled={cloudMediaSyncEnabled} multiple onFiles={addFiles} onRemove={removeMedia} />
          </div>
          </EditorSection>}
          <EditorSection id="editor-memory" number="04" title="现场回忆" description="标签、曲目和感受属于你，日后回顾更容易找到。">
          {draft.category==="concert"&&<EditorField className="is-wide" label="巡演主题（人工确认）"><input value={draft.tags.filter(tag=>/^主题\s*[:：]/.test(tag)).map(tag=>tag.replace(/^主题\s*[:：]\s*/,"")).join(" / ")} placeholder="留空自动识别；填写后优先使用此主题" maxLength={48} onChange={event=>setDraft({...draft,tags:[...draft.tags.filter(tag=>!/^主题\s*[:：]/.test(tag)),...(event.target.value?["主题："+event.target.value]:[])]})}/></EditorField>}
          <EditorField className="is-wide" label="标签"><input value={draft.tags.filter(tag=>draft.category!=="concert"||!/^主题\s*[:：]/.test(tag)).join(" / ")} onChange={(event) => setDraft({ ...draft, tags: [...(draft.category==="concert"?draft.tags.filter(tag=>/^主题\s*[:：]/.test(tag)):[]),...splitTextList(event.target.value)] })} /></EditorField>
          <EditorField className="is-wide" label="曲目"><textarea value={draft.setlist.join("\n")} onChange={(event) => setDraft({ ...draft, setlist: splitTextList(event.target.value) })} /></EditorField>
          <EditorField className="is-wide" label="演出记录"><textarea value={draft.note || ""} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></EditorField>
          </EditorSection>
        </div>
        <footer className="editor-footer-v2">{saveError && <span className="editor-save-error-v3" role="alert">{saveError}</span>}<button className="button ghost" type="button" onClick={requestClose}>取消</button><button className="button primary" disabled={saving || mediaBusy || recognizing} type="submit">{saving ? <Loader2 className="spin" /> : <Check />}{mediaBusy ? "图片正在处理" : "保存记录"}</button></footer>
      </form>
    </div>
    {discardOpen && <ConfirmDialog action={{ title: "放弃这次编辑？", message: "尚未保存的文字和图片修改会丢失；已经保存在档案中的内容不受影响。", confirmLabel: "放弃修改", danger: true, onConfirm: async () => { setDiscardOpen(false); onCancel(); } }} onClose={() => setDiscardOpen(false)} />}
    </>
  );
}

function EditorSection({ id, number, title, description, children }: { id: string; number: string; title: string; description: string; children: ReactNode }) {
  return <section id={id} className="editor-section-v3"><header><span>{number} / SECTION</span><h3>{title}</h3><p>{description}</p></header><div className="editor-section-fields-v3">{children}</div></section>;
}

function EditorField({ label, className = "", children, asGroup = false }: { label: string; className?: string; children: ReactNode; asGroup?: boolean }) {
  if (asGroup) return <div className={`editor-field-v2 ${className}`} role="group" aria-label={label}><span>{label}</span>{children}</div>;
  return <label className={`editor-field-v2 ${className}`}><span>{label}</span>{children}</label>;
}

function mergeImportDraftIntoRecord(record: EventRecord, imported: ImportDraft): EventRecord {
  const reliable = imported.importConfidence >= 0.4;
  let media = record.media;
  const mediaSource = imported.sourceChannel === "damai" ? "damai" as const : "external" as const;
  if (imported.posterUrl) {
    media = media.filter((item) => item.kind !== "poster").concat(makeMedia(record.id, "poster", imported.posterUrl, "公开海报", mediaSource));
  }
  if (imported.seatMapUrl) {
    media = media.filter((item) => item.kind !== "seatMap").concat(makeMedia(record.id, "seatMap", imported.seatMapUrl, "座位图", mediaSource));
  }
  return {
    ...record,
    ...(reliable && imported.title ? { title: imported.title } : {}),
    ...(reliable && imported.date ? { date: imported.date, status: imported.status } : {}),
    ...(reliable && imported.time ? { time: imported.time } : {}),
    ...(reliable && imported.city ? { city: imported.city } : {}),
    ...(reliable && imported.venue ? { venue: imported.venue } : {}),
    ...(reliable && imported.address ? { address: imported.address } : {}),
    ...(reliable && imported.artists.length ? { artists: imported.artists, lineup: imported.artists.map((name) => ({ name, role: "artist" as const })) } : {}),
    ...(reliable && imported.publicPriceRange ? { publicPriceRange: imported.publicPriceRange } : {}),
    sourceChannel: record.sourceChannel,
    sourceUrl: imported.sourceUrl || record.sourceUrl,
    importConfidence: imported.importConfidence,
    media,
  };
}

function MediaEditorCard({
  label, kind, items, state = "idle", error, multiple, cloudMediaSyncEnabled, onFiles, onRemove,
}: {
  label: string;
  kind: MediaKind;
  items: MediaAsset[];
  state?: MediaProcessState;
  error?: string;
  multiple?: boolean;
  cloudMediaSyncEnabled: boolean;
  onFiles: (kind: MediaKind, files: File[]) => Promise<void>;
  onRemove: (id: string) => void;
}) {
  const cloudCount = items.filter((item) => Boolean(item.storagePath)).length;
  const localPending = items.filter((item) => !item.storagePath && item.src.startsWith("data:")).length;
  const status = state === "processing"
    ? "本机正在处理…"
    : state === "error"
      ? "处理失败"
      : !items.length
        ? "尚未添加"
        : localPending
          ? cloudMediaSyncEnabled
            ? `本机已准备 · ${localPending} 张待云端同步`
            : `本机已准备 · ${items.length} 张`
          : cloudCount === items.length
            ? `云端已同步 · ${items.length} 张`
            : cloudCount
              ? `云端 ${cloudCount} · 其他 ${items.length - cloudCount}`
              : `外部图片 · ${items.length} 张`;

  return <article className={`media-editor-card-v2 is-${state}`}>
    <header><strong>{label}</strong><span>{status}</span></header>
    <div className="media-editor-thumbs-v2">
      {items.length ? items.slice(0, 3).map((item) => <figure key={item.id}>
        <OverlayMedia media={item} alt={item.title || label} />
        <i className="media-editor-sync-badge-v2">{item.storagePath ? "云端" : item.src.startsWith("data:") ? cloudMediaSyncEnabled ? "待同步" : "本机" : "外部"}</i>
        <button type="button" aria-label={`移除${label}`} onClick={() => onRemove(item.id)}><X /></button>
      </figure>) : <span className="media-editor-empty-v2"><ImagePlus />暂无{label}</span>}
      {items.length > 3 && <span className="media-editor-more-v2">+{items.length - 3}</span>}
    </div>
    <footer>
      <label>
        <Upload />{items.length && kind !== "livePhoto" ? "更换" : "选择图片"}
        <input
          type="file"
          accept="image/*"
          multiple={multiple}
          aria-label={`${label}选择图片`}
          data-media-kind={kind}
          onClick={(event) => { event.currentTarget.value = ""; }}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files || []);
            if (files.length) void onFiles(kind, files);
          }}
        />
      </label>
      {error && <small>{error}</small>}
    </footer>
  </article>;
}

export function ImportDrawer({ onClose, onSave, flash }: { onClose: () => void; onSave: (record: EventRecord) => Promise<unknown>; flash: (message: string) => void }) {
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<ImportDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState("");
  const [importError, setImportError] = useState("");
  const requestClose = () => { if (!loading) onClose(); };
  const importTitle = useId();
  const instructionId = useId();
  const importRef = useDialogBehavior({ onClose: requestClose, allowEscape: !loading, focusSelector: '.editor-header-v2 button' });

  function updateDraft(id: string, patch: Partial<ImportDraft>) {
    setDrafts((current) => current.map((draft) => draft.id === id ? { ...draft, ...patch } : draft));
  }

  async function parse() {
    if (loading) return;
    setLoading(true);
    setImportError("");
    try {
      const next = await createDraftsFromText(text);
      setDrafts(next);
      flash(`生成 ${next.length} 条草稿`);
    } catch (reason) {
      setImportError(reason instanceof Error ? reason.message : "无法识别该演出信息");
    } finally {
      setLoading(false);
    }
  }

  async function importImages(files: FileList | null) {
    if (!files?.length || loading) return;
    setLoading(true);
    setImportError("");
    let imported = 0;
    try {
      for (const file of Array.from(files)) {
        const record = blankImportedRecord(file.name.replace(/\.[^.]+$/, ""));
        record.media = [await fileToMedia(record.id, "poster", file)];
        await onSave(record);
        imported += 1;
      }
      flash(`已导入 ${imported} 张海报档案`);
    } catch (reason) {
      setImportError(`已保存 ${imported} 张；后续处理失败：${reason instanceof Error ? reason.message : "未知错误"}`);
    } finally {
      setLoading(false);
    }
  }


  async function importScreenshots(files: FileList | null) {
    if (!files?.length || loading) return;
    setLoading(true);
    setImportError("");
    setOcrProgress("正在准备截图识别…");
    try {
      const nextDrafts: ImportDraft[] = [];
      for (const file of Array.from(files)) {
        const recognized = await recognizeTicketScreenshot(file, (progress, status) => setOcrProgress(`${status} ${Math.round(progress * 100)}%`));
        nextDrafts.push(...await createDraftsFromText(recognized));
      }
      setDrafts(nextDrafts);
      flash(`已从 ${files.length} 张截图识别 ${nextDrafts.length} 条草稿`);
    } catch (reason) {
      setImportError(reason instanceof Error ? reason.message : "截图识别失败");
    } finally {
      setLoading(false);
      setOcrProgress("");
    }
  }

  async function saveDraft(draft: ImportDraft) {
    if (loading) return;
    setLoading(true);
    setImportError("");
    try {
      await onSave(draftToRecord(draft));
      setDrafts((current) => current.filter((item) => item.id !== draft.id));
      flash("已加入档案：" + draft.title);
    } catch (reason) {
      setImportError(reason instanceof Error ? reason.message : "保存失败，请检查本机空间或连接状态");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div ref={importRef} className="overlay-backdrop" onClick={loading ? undefined : requestClose}>
      <aside className="import-drawer-v2" role="dialog" aria-labelledby={importTitle} aria-modal="true" onClick={(event) => event.stopPropagation()}>
        <header className="editor-header-v2"><div><h2 id={importTitle}>批量添加</h2><small id={instructionId}>粘贴票务链接或文字以生成草稿。截图可识别；仅存海报会直接加入档案。</small></div><button type="button" aria-label="关闭批量导入" disabled={loading} onClick={requestClose}><X /></button></header>
        <textarea aria-label="票务链接或文字" aria-describedby={instructionId} disabled={loading} value={text} onChange={(event) => setText(event.target.value)} placeholder="粘贴大麦、纷玩岛、票星球演出链接，或票务页文字。也可直接使用下方截图识别。" />
        <div className="import-actions-v2"><button className="button primary" disabled={loading || !text.trim()} type="button" onClick={() => void parse()}>{loading ? <Loader2 className="spin" /> : <Sparkles />}识别链接/文字</button><label className="button ghost"><ImagePlus />海报 / 截图识别<input type="file" accept="image/*" multiple disabled={loading} onChange={(event) => void importScreenshots(event.target.files)} /></label><label className="button ghost"><Upload />仅海报导入<input type="file" accept="image/*" multiple disabled={loading} onChange={(event) => void importImages(event.target.files)} /></label>{ocrProgress && <span className="import-ocr-progress-v2" role="status">{ocrProgress}</span>}</div>
        {importError && <p className="import-error-v3" role="alert">{importError}</p>}
        {drafts.length > 0 && <h3 className="import-drafts-title">待核对草稿 <span>{drafts.length}</span></h3>}
        <div className="import-drafts-v2">
          {drafts.map((draft) => (
            <article key={draft.id}>
              <div className="import-draft-poster-v2">
                {draft.posterUrl ? <img src={draft.posterUrl} alt="" loading="lazy" decoding="async" /> : <span><ImagePlus />海报待补</span>}
              </div>
              <div className="import-draft-copy-v2">
                <span>{categoryLabels[draft.category]} · 置信度 {Math.round(draft.importConfidence * 100)}%{draft.seatMapUrl ? " · 已识别座位图" : ""}{!draft.date ? " · 日期待核实" : ""}</span>
                <input className="import-draft-title-v2" value={draft.title} onChange={(event) => updateDraft(draft.id, { title: event.target.value })} aria-label="演出名称" />
                <p>{draft.city || "城市待补"} · {draft.venue || "场馆待补"}{draft.publicPriceRange ? ` · 公开票价 ${draft.publicPriceRange}` : ""}</p>
                <PurchaseSelect value={draft.purchaseChannel || ""} onChange={purchaseChannel => updateDraft(draft.id,{ purchaseChannel })} />
                <TicketChoices options={draft} value={draft}
                  onSession={session => updateDraft(draft.id,{ ...session, status: normalizeStatus(undefined,session.date) })}
                  onPrice={price => updateDraft(draft.id,{ price })} />
                <div className="import-draft-fields-v2">
                  <label>日期<input type="date" value={draft.date} onChange={(event) => updateDraft(draft.id, { date: event.target.value, status: normalizeStatus(undefined,event.target.value) })} /></label>
                  <label>时间<input type="time" value={draft.time || ""} onChange={(event) => updateDraft(draft.id, { time: event.target.value })} /></label>
                  <label>本人票价<input type="number" min="0" step="0.01" value={draft.price ?? ""} onChange={(event) => updateDraft(draft.id, { price: event.target.value ? Number(event.target.value) : null })} placeholder="可修改" /></label>
                </div>
              </div>
              <button className="button primary" type="button" disabled={loading || !draft.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(draft.date)} title={!draft.date ? "请先补充真实演出日期" : undefined} onClick={() => void saveDraft(draft)}>{loading ? "处理中…" : "加入档案"}</button>
            </article>
          ))}
        </div>
      </aside>
    </div>
  );
}

export function ImageZoom({ media, onClose }: { media: MediaAsset; onClose: () => void }) {
  const zoomRef = useDialogBehavior({ onClose, focusSelector: 'button[aria-label="关闭"]' });
  const src = useCachedMediaSrc(media);
  const [failed,setFailed]=useState("");
  const [loaded,setLoaded]=useState("");
  const [copied,setCopied]=useState(false);
  const [resolved,setResolved]=useState(false);
  useEffect(()=>{
    let active=true;
    setResolved(false);
    setCopied(false);
    void resolveMediaSource(media).catch(()=>"").then(()=>{if(active)setResolved(true);});
    return ()=>{active=false;};
  },[media.id,media.src,media.storagePath,media.updatedAt]);
  const visible=Boolean(src && src!==failed);
  const ready=visible && loaded===src;
  const localImage=/^(?:blob:|data:)/.test(src);
  const publicUrl=!media.storagePath && media.source!=="supabase" && /^https?:\/\//i.test(media.src) ? media.src : "";
  return <div ref={zoomRef} className="image-zoom-v2" role="dialog" aria-label="放大查看图片" aria-modal="true" onClick={onClose}>
    <button type="button" aria-label="关闭" onClick={event=>{event.stopPropagation();onClose();}}><X /></button>
    {visible ? <img key={src} src={src} alt={media.title||"演出图片"}
      onClick={event=>event.stopPropagation()} onLoad={()=>setLoaded(src)} onError={()=>setFailed(src)} />
      : <p className="image-zoom-status" role="status">{failed||resolved ? "这张原图暂时无法打开。" : "正在读取图片…"}</p>}
    {(ready||publicUrl)&&<div onClick={event=>event.stopPropagation()}>
      {ready&&(localImage||publicUrl)&&<a className="button primary" href={src}
        download={localImage?(media.title||"live-memory-image"):undefined}
        target={localImage?undefined:"_blank"} rel={localImage?undefined:"noreferrer"}>
        {localImage?<Download/>:<ExternalLink/>}{localImage?"下载":"打开原图"}
      </a>}
      {publicUrl&&<button className="button ghost" type="button"
        onClick={()=>void navigator.clipboard?.writeText(publicUrl).then(()=>setCopied(true)).catch(()=>{})}>
        <Copy/>{copied?"已复制":"复制地址"}
      </button>}
    </div>}
  </div>;
}

export function ConfirmDialog({ action, onClose }: { action: ConfirmAction; onClose: () => void }) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const confirmRef = useDialogBehavior({ onClose, allowEscape: !working });
  async function confirm() { setWorking(true); setError(""); try { await action.onConfirm(); onClose(); } catch (reason) { setError(reason instanceof Error ? reason.message : "操作失败，请稍后重试"); } finally { setWorking(false); } }
  return <div ref={confirmRef} className="dialog-backdrop-v2" onClick={working ? undefined : onClose}><section className="confirm-dialog-v2" role="alertdialog" aria-modal="true" aria-label={action.title} onClick={(event) => event.stopPropagation()}><span><Trash2 /></span><h2>{action.title}</h2><p>{action.message}</p>{error && <p className="dialog-error-v3" role="alert">{error}</p>}<div><button className="button ghost" type="button" disabled={working} onClick={onClose}>取消</button><button className={`button ${action.danger ? "danger" : "primary"}`} type="button" disabled={working} onClick={() => void confirm()}>{working ? <Loader2 className="spin" /> : <Trash2 />}{action.confirmLabel}</button></div></section></div>;
}

export function SyncConflictDialog({ conflicts, settings, onResolve, onDismiss }: { conflicts: SyncConflict[]; settings: AppSettings; onResolve: (resolved: EventRecord[]) => Promise<void>; onDismiss: () => void }) {
  const [working, setWorking] = useState(false);
  const [remaining, setRemaining] = useState(conflicts);
  const conflictRef = useDialogBehavior({ onClose: onDismiss, allowEscape: !working });
  useEffect(() => setRemaining(conflicts), [conflicts]);
  async function resolveOne(conflict: SyncConflict, choice: "local" | "cloud") { setWorking(true); try { const resolved = await resolveSyncConflict(settings, conflict, choice); const next = remaining.filter((item) => item.recordId !== conflict.recordId); setRemaining(next); if (!next.length) await onResolve([resolved]); } finally { setWorking(false); } }
  async function resolveAll(choice: "local" | "cloud") { setWorking(true); try { const resolved = await resolveAllConflicts(settings, remaining, choice); setRemaining([]); await onResolve(resolved); } finally { setWorking(false); } }
  return <div ref={conflictRef} className="dialog-backdrop-v2" onClick={working ? undefined : onDismiss}><section className="conflict-dialog-v2" role="dialog" aria-modal="true" aria-label="处理云同步冲突" onClick={(event) => event.stopPropagation()}><header><span>SYNC CONFLICT</span><h2>{remaining.length} 条记录同时被修改</h2><p>选择本地或云端版本，不再静默覆盖。</p></header>{remaining.length > 1 && <div className="conflict-bulk-v2"><button className="button ghost" disabled={working} type="button" onClick={() => void resolveAll("local")}>全部保留本地</button><button className="button ghost" disabled={working} type="button" onClick={() => void resolveAll("cloud")}>全部保留云端</button></div>}<div>{remaining.map((conflict) => <article key={conflict.recordId}><strong>{conflict.title}</strong><p>本地：{new Date(conflict.localUpdatedAt).toLocaleString("zh-CN")}<br />云端：{new Date(conflict.cloudUpdatedAt).toLocaleString("zh-CN")}</p><div><button className="button primary" disabled={working} type="button" onClick={() => void resolveOne(conflict, "local")}>保留本地</button><button className="button ghost" disabled={working} type="button" onClick={() => void resolveOne(conflict, "cloud")}>保留云端</button></div></article>)}</div><footer><button className="button ghost" type="button" disabled={working} onClick={onDismiss}>稍后处理</button></footer></section></div>;
}

function OverlayMedia({ media, alt, fallback = "图片待补", priority = false }: { media?: MediaAsset; alt?: string; fallback?: ReactNode; priority?: boolean }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [scope] = useState(mediaScopeVersion);
  const [near, setNear] = useState(priority);
  useEffect(() => {
    if (near || !anchor.current || scope!==mediaScopeVersion()) return;
    return observeOverlayMedia(anchor.current, () => { if(scope===mediaScopeVersion()) setNear(true); });
  }, [near,scope]);
  // No per-image cache subscriber or request before this thumbnail nears the viewport.
  return near && media && scope===mediaScopeVersion()
    ? <ResolvedOverlayMedia key={media.id} priority={priority} media={media} scope={scope} alt={alt || ""} fallback={fallback} />
    : <span ref={anchor} className="overlay-media-fallback" aria-hidden="true">{media ? null : fallback}</span>;
}

function ResolvedOverlayMedia({media, scope, priority, alt, fallback}:{media:MediaAsset; scope:number; priority:boolean; alt:string; fallback:ReactNode}) {
  // A visible detail from the old account must never restart its request in the new scope.
  const [src,setSrc]=useState(()=>scope===mediaScopeVersion()?peekResolvedMediaSource(media):"");
  useEffect(()=>{
    let active=true;
    const clear=()=>{active=false;setSrc("");};
    window.addEventListener("live-memory:media-cache-scope",clear);
    setSrc(scope===mediaScopeVersion()?peekResolvedMediaSource(media):"");
    if (scope===mediaScopeVersion()) void resolveMediaSource(media)
      .then(next=>{if(active && scope===mediaScopeVersion())setSrc(next);}).catch(()=>{if(active)setSrc("");});
    return ()=>{active=false;window.removeEventListener("live-memory:media-cache-scope",clear);};
  },[scope,media.id,media.src,media.storagePath,media.updatedAt]);
  const [failed,setFailed] = useState("");
  if (!src) return <span className="overlay-media-fallback">{media.src || media.storagePath ? "图片待显示" : fallback}</span>;
  if (failed === src) return <span className="overlay-media-fallback">{media.storagePath ? "云端图片待刷新" : fallback}</span>;
  return <img key={src} src={src} alt={alt} loading={priority?"eager":"lazy"} decoding="async" onError={() => {
    setFailed(src);
    if (media.storagePath) window.dispatchEvent(new Event("live-memory:cloud-media-refresh"));
  }} />;
}

function Info({ label, value }: { label: string; value: ReactNode }) { return <p><span>{label}</span><strong>{value}</strong></p>; }

function blankImportedRecord(title: string): EventRecord {
  const timestamp = nowIso();
  return { schemaVersion: 2, id: createId("record"), title, category: "concert", status: "watched", recordState: "normal", date: new Date().toISOString().slice(0, 10), city: "", venue: "", artists: [], lineup: [], price: null, companions: [], tags: [], setlist: [], sourceChannel: "", media: [], favorite: false, colors: ["#101418", "#dfff4f"], createdAt: timestamp, updatedAt: timestamp };
}

function draftToRecord(draft: ImportDraft): EventRecord {
  const record = blankImportedRecord(draft.title);
  const media: MediaAsset[] = [];
  const mediaSource = draft.sourceChannel === "damai" ? "damai" as const : "external" as const;
  if (draft.posterUrl) media.push(makeMedia(record.id, "poster", draft.posterUrl, "公开海报", mediaSource));
  if (draft.seatMapUrl) media.push(makeMedia(record.id, "seatMap", draft.seatMapUrl, "座位图", mediaSource));
  return { ...record, category: draft.category, status: draft.status, date: draft.date, time: draft.time, city: draft.city, venue: draft.venue, address: draft.address, artists: draft.artists, lineup: draft.artists.map((name) => ({ name, role: "artist" })), price: draft.price ?? null, publicPriceRange: draft.publicPriceRange, note: draft.note, sourceChannel: draft.purchaseChannel || "", sourceUrl: draft.sourceUrl, importConfidence: draft.importConfidence, media };
}
