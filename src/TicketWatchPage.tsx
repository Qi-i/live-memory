import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAccess } from "./access";
import {
  beijingSaleTime, calendarFor, checkPrompt, emptyWatch, maxOffset, platforms, readWatch, safeSource,
  statusText, suggestedOffsets, validateWatch, watchLink, watchPrefix, writeWatch,
  type WatchDraft, type WatchItem,
} from "./ticketWatch";
import "./ticketWatch.css";
import { PlatformLogo } from "./TicketPlatform";
import { createDraftsFromText, detectTicketingPlatform, getDamaiItemId } from "./importers";
import { sourceLabels, type EventRecord, type ImportDraft } from "./domain";
import { linkedRecord } from "./storage";

export function TicketWatchPage() {
  const { mode, user, leaveGuest } = useAccess();
  const scope = mode === "account" && user?.id ? "account:" + user.id : mode === "device" ? "device" : "";
  if (!scope) return <main className="ticket-watch">
    <a href={watchLink(location.href, false)}>返回现场记</a>
    <h1>演出待抢票</h1>
    <p>登录账号或打开本机档案后使用。访客无法查看私人清单。</p>
    {mode === "guest" && <button type="button" onClick={leaveGuest}>退出访客模式</button>}
  </main>;
  return <TicketWatchWorkspace key={scope} scope={scope} />;
}

const offsetLabel = (value: number) => value === 1440 ? "提前 1 天" : "提前 " + value + " 分钟";

function PurchaseSummary({ id, scope }: { id: string; scope: string }) {
  const [purchase,setPurchase] = useState<Pick<EventRecord,"sourceChannel"|"date"|"time"|"price">>();
  useEffect(()=>{
    let active=true;
    const refresh = async()=>{
      try {
        const linked = await linkedRecord(id,scope === "device" ? "device-local" : scope.slice(8).toLowerCase());
        if (!active) return;
        if (!linked || linked.deletedAt) { setPurchase(undefined); return; }
        const { sourceChannel, date, time, price } = linked;
        setPurchase({ sourceChannel, date, time, price });
      } catch { if (active) setPurchase(undefined); }
    };
    void refresh();
    window.addEventListener("focus",refresh);
    return ()=>{ active=false; window.removeEventListener("focus",refresh); };
  },[id,scope]);
  if (!purchase) return null;
  return <p className="watch-purchase-summary"><PlatformLogo channel={purchase.sourceChannel}/>
    {sourceLabels[purchase.sourceChannel]} · {purchase.date} {purchase.time}
    {purchase.price != null ? " · ¥"+purchase.price : ""}</p>;
}

function TicketWatchWorkspace({ scope }: { scope: string }) {
  const [items, setItems] = useState<WatchItem[]>([]);
  const [draft, setDraft] = useState<WatchDraft | null>(null);
  const [editing, setEditing] = useState<WatchItem | null>(null);
  const [customOffsets, setCustomOffsets] = useState("");
  const [deleting, setDeleting] = useState("");
  const [error, setError] = useState("");
  const [preview,setPreview] = useState<ImportDraft | null>(null);
  const request = useRef(0);
  const [reading,setReading] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [manualCopy, setManualCopy] = useState("");
  const [storageAvailable, setStorageAvailable] = useState(true);
  const active = useRef(true);
  const writePending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<"all" | "archived" | WatchDraft["status"]>("all");

  function reload() {
    try {
      setItems(readWatch(localStorage, scope));
      setStorageAvailable(true);
    } catch {
      setStorageAvailable(false);
      setError("无法访问此浏览器的本地存储。");
    }
  }
  useEffect(() => {
    active.current = true;
    reload();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(watchPrefix(scope))) reload();
    };
    window.addEventListener("storage", onStorage);
    return () => { active.current = false; window.removeEventListener("storage", onStorage); };
  }, [scope]);

  function edit(item: WatchItem | null) {
    setEditing(item);
    request.current++;
    setReading(false);
    setPreview(null);
    const base = item || emptyWatch();
    setDraft(base);
    setCustomOffsets(base.offsets.filter(o => !suggestedOffsets.some(n => n === o)).join(", "));
    setError("");
    setFeedback("");
    setManualCopy("");
    setDeleting("");
  }

  function promote(item: WatchItem) {
    try {
      const url = new URL(watchLink(location.href, false));
      url.searchParams.set("fromWatch","1");
      sessionStorage.setItem(watchPrefix(scope)+"promotion", JSON.stringify({id:item.id,revision:item.revision}));
      location.assign(url.href);
    } catch { setError("无法打开演出档案，请允许此站点使用浏览器存储。"); }
  }

  async function readListing() {
    const url = safeSource(draft?.sourceUrl || "");
    if (detectTicketingPlatform(url) !== "damai" || !getDamaiItemId(url)) {
      setError("请粘贴含项目编号的大麦演出详情页链接。其他链接可保存为来源。");
      return;
    }
    const seq = ++request.current;
    setReading(true);
    setError("");
    setPreview(null);
    try {
      const [info] = await createDraftsFromText(url);
      if (seq !== request.current) return;
      if (!info || !(info.date || info.venue || info.tiers?.length || info.saleTime || info.importConfidence >= 0.5))
        throw Error("未读到公开场次或票档。可保留链接并手动填写。");
      setPreview(info);
    } catch (err) {
      if (seq === request.current) setError(err instanceof Error ? err.message : "未能读取链接，请手动填写。");
    } finally { if (seq === request.current) setReading(false); }
  }

  function applyListing(info: ImportDraft) {
    setDraft(prev=>prev ? {
      ...prev,
      name: info.title && info.title !== "大麦项目" ? info.title.slice(0,100) : prev.name,
      city: info.city || prev.city, venue: info.venue || prev.venue,
      artist: prev.artist || info.artists.join(" / ").slice(0,80),
      sessions: info.sessions?.length ? info.sessions : info.date ? [{ date:info.date,time:info.time || "" }] : prev.sessions,
      tiers: info.tiers?.length ? info.tiers : prev.tiers,
      ...(info.saleTime && beijingSaleTime(info.saleTime) ? { saleTime:info.saleTime, status:"scheduled" as const } : {}),
    } : prev);
    setPreview(null);
    setFeedback("已填入表单，核对后保存。");
  }

  function change<K extends keyof WatchDraft>(key: K, value: WatchDraft[K]) {
    setDraft(previous => previous ? { ...previous, [key]: value } : previous);
  }

  const lockedWrite = (id: string, expectedRevision: string | null, value: WatchItem | null) => {
    if (!navigator.locks) throw new Error("此浏览器不支持安全的多标签页保存，请用新版本浏览器。");
    return navigator.locks.request(watchPrefix(scope) + id, () => {
      if (!active.current) return;
      writeWatch(localStorage, scope, id, expectedRevision, value);
    });
  };

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || writePending.current) return;
    writePending.current = true;
    setBusy(true);
    setError("");
    try {
      const fields = customOffsets.trim()
        ? customOffsets.trim().split(/[,，\s]+/).map(part => /^\d+$/.test(part) ? Number(part) : NaN) : [];
      const values = validateWatch({ ...draft, offsets: [
        ...draft.offsets.filter(o => suggestedOffsets.some(n => n === o)), ...fields,
      ] });
      const id = editing?.id ?? crypto.randomUUID();
      await lockedWrite(id, editing?.revision ?? null, { ...values, id, revision: crypto.randomUUID() });
      setDraft(null);
      setEditing(null);
      setFeedback("已保存到此浏览器。");
      reload();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "保存失败。"); }
    finally { writePending.current = false; if (active.current) setBusy(false); }
  }

  async function remove(item: WatchItem) {
    if (writePending.current) return;
    writePending.current = true;
    setBusy(true);
    try {
      await lockedWrite(item.id, item.revision, null);
      if (editing?.id === item.id) { setDraft(null); setEditing(null); }
      setDeleting("");
      setError("");
      setFeedback("已删除。已导入的日历提醒需在日历中单独删除。");
      reload();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "删除失败。"); }
    finally { writePending.current = false; if (active.current) setBusy(false); }
  }

  function exportCalendar(item: WatchItem) {
    try {
      const data = calendarFor(item);
      const href = URL.createObjectURL(new Blob([data], { type: "text/calendar;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = href;
      a.download = "live-memory-ticket-" + item.id + ".ics";
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 1500);
      setError("");
      setFeedback("已导出日历文件。导入日历并确认提醒已启用；改期后请更新日历里的旧提醒。");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "导出失败。"); }
  }

  async function copyPrompt(item: WatchItem) {
    const prompt = checkPrompt(item);
    setManualCopy("");
    setError("");
    try {
      await navigator.clipboard.writeText(prompt);
      setFeedback("已复制。把它发送给 ChatGPT 或 Dot 创建跟踪；现场记未创建任务。");
    } catch {
      setManualCopy(prompt);
      setFeedback("请复制下方文字，发送给 ChatGPT 或 Dot。");
    }
  }

  const visible = items.filter(item => filter === "all" || (item.archivedId ? filter === "archived" : item.status === filter));
  return <main className="ticket-watch">
    <header className="ticket-watch-head">
      <div><a href={watchLink(location.href, false)}>← 返回现场记</a><h1>演出待抢票</h1></div>
      <button type="button" className="ticket-watch-primary" disabled={!storageAvailable || busy} onClick={() => edit(null)}>新增待抢票</button>
    </header>
    <p className="ticket-watch-note">清单和代抢备注仅存于此浏览器。选择“已抢到”并保存后，演出会加入档案。网页不会自动检查公告、推送提醒或下单。</p>
    {error && <p role="alert" className="ticket-watch-error">{error}</p>}
    {feedback && <p role="status" className="ticket-watch-note">{feedback}</p>}
    {manualCopy && <label>跟踪任务文字<textarea readOnly rows={5} value={manualCopy} onFocus={e => e.currentTarget.select()} /></label>}
    {draft && <form onSubmit={save} className="ticket-watch-form ticket-watch-card" aria-label={editing ? "编辑待抢票" : "新增待抢票"}>
      <h2>{editing ? "编辑待抢票" : "新增待抢票"}</h2>
      <div className="ticket-watch-fields">
        <label>演出名称 <input required maxLength={100} value={draft.name} onChange={e => change("name", e.target.value)} /></label>
        <label>艺人 <input maxLength={80} value={draft.artist} onChange={e => change("artist", e.target.value)} /></label>
        <label>城市 <input maxLength={40} value={draft.city} onChange={e => change("city", e.target.value)} /></label>
        <label>状态 <select aria-label="状态" value={draft.status} onChange={e => change("status", e.target.value as WatchDraft["status"])}>
          {Object.entries(statusText).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>售票平台 <PlatformLogo channel={draft.platform}/><select aria-label="售票平台" value={draft.platform} onChange={e => change("platform", e.target.value as WatchDraft["platform"])}>
          <option value="">未填写</option>{platforms.map(value => <option key={value}>{value}</option>)}
        </select></label>
        {draft.platform === "自定义" && <label>自定义平台 <input required maxLength={40} value={draft.customPlatform} onChange={e => change("customPlatform", e.target.value)} /></label>}
        <label>来源标记 <select aria-label="来源标记" value={draft.sourceKind} onChange={e => change("sourceKind", e.target.value as WatchDraft["sourceKind"])}>
          <option value="unverified">个人备注／待核实</option><option value="official">官方来源（手动确认）</option>
        </select></label>
        <label>来源链接 <input type="url" required={draft.sourceKind === "official"} maxLength={2048} placeholder="https://…" value={draft.sourceUrl} onChange={e => { request.current++; setReading(false); setPreview(null); setDraft({...draft,sourceUrl:e.target.value,sourceKind:"unverified"}); }} /></label>
        <button type="button" disabled={!draft.sourceUrl.trim() || reading} onClick={()=>void readListing()}>{reading ? "正在读取…" : "读取大麦链接"}</button>
        {draft.status === "scheduled" && <label>开票时间（北京时间） <input type="datetime-local" required value={draft.saleTime} onChange={e => change("saleTime", e.target.value)} /></label>}
      </div>
      {preview && <section aria-label="上架信息预览" className="ticket-watch-note">
        <strong>{preview.title}</strong>
        <p>{[preview.city,preview.venue].filter(Boolean).join(" · ")}</p>
        <p>{preview.sessions?.map(s=>s.date+" "+s.time).join("、") || preview.date}</p>
        {!!preview.tiers?.length && <p>票档：¥{preview.tiers.join(" / ¥")}</p>}
        {preview.saleTime && <p>开票：{preview.saleTime.replace("T"," ")}</p>}
        <button type="button" onClick={()=>applyListing(preview)}>应用到本条</button>
      </section>}
      {!preview && !!draft.sessions?.length && <p>已读取 {draft.sessions.length} 个场次，可在“已抢到”时选场次和票档。</p>}
      <label>代抢备注（仅本地） <textarea rows={3} maxLength={1000} value={draft.assistance} onChange={e => change("assistance", e.target.value)} /></label>
      <fieldset>
        <legend>开票提醒（导出到日历）</legend>
        <div className="ticket-watch-options">
          {suggestedOffsets.map(o => <label key={o}><input type="checkbox" checked={draft.offsets.includes(o)} onChange={e => change("offsets", e.target.checked ? [...draft.offsets, o] : draft.offsets.filter(n => n !== o))} />{offsetLabel(o)}</label>)}
        </div>
        <label>自定义提前分钟数 <input value={customOffsets} placeholder="例如 60, 5" onChange={e => setCustomOffsets(e.target.value)} /></label>
        <small>可填多个 1–{maxOffset} 分钟，用逗号分隔。</small>
      </fieldset>
      <div className="ticket-watch-options"><button className="ticket-watch-primary" type="submit" disabled={!storageAvailable || busy || reading}>保存</button><button type="button" disabled={busy} onClick={() => { request.current++; setDraft(null); setEditing(null); setError(""); }}>取消</button></div>
    </form>}
    <label className="ticket-watch-filter">筛选状态 <select value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
      <option value="all">全部状态</option>{Object.entries(statusText).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="archived">已抢到</option>
    </select></label>
    {storageAvailable && !visible.length && <p className="ticket-watch-note">{items.length ? "没有符合筛选条件的记录。" : "还没有待抢票记录。"}</p>}
    <div className="ticket-watch-list">
      {visible.map(item => {
        const source = safeSource(item.sourceUrl);
        const time = beijingSaleTime(item.saleTime);
        return <article className="ticket-watch-card" key={item.id}>
          <div className="ticket-watch-item-head"><h2>{item.name}</h2><strong>{item.archivedId ? "已抢到" : statusText[item.status]}</strong></div>
          {item.archivedId ? <PurchaseSummary id={item.archivedId} scope={scope}/> : [item.artist, item.city, item.customPlatform || item.platform].some(Boolean) && <p><PlatformLogo channel={item.platform}/>{[item.artist, item.city, item.customPlatform || item.platform].filter(Boolean).join(" · ")}</p>}
          {!item.archivedId && item.saleTime && <p>开票：{item.saleTime.replace("T", " ")}（北京时间）</p>}
          {source && <p><a href={source} target="_blank" rel="noopener noreferrer">{item.sourceKind === "official" ? "官方来源（手动确认）" : "待核实来源"}</a></p>}
          {item.assistance && <p className="ticket-watch-assistance">代抢备注：{item.assistance}</p>}
          <div className="ticket-watch-options">
            {item.archivedId ? <a href={watchLink(location.href,false)}>查看演出档案</a> : <>
              <button type="button" className="ticket-watch-primary" disabled={busy} onClick={()=>promote(item)}>已抢到</button>
              <button type="button" disabled={busy} onClick={() => edit(item)}>编辑</button>
            </>}
            {deleting === item.id ? <>
              <span>删除这条待抢票记录？</span><button type="button" disabled={busy} onClick={() => void remove(item)}>确认删除</button>
              <button type="button" onClick={() => setDeleting("")}>保留</button>
            </> : <button type="button" onClick={() => setDeleting(item.id)}>删除</button>}
            {!item.archivedId && item.status === "scheduled" && time && time > new Date() && <button type="button" onClick={() => exportCalendar(item)}>导出日历提醒</button>}
            {!item.archivedId && item.status !== "scheduled" && <button type="button" onClick={() => void copyPrompt(item)}>复制公告跟踪任务</button>}
          </div>
        </article>;
      })}
    </div>
  </main>;
}
