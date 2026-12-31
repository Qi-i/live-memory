import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Image as ImageIcon, Plus, RefreshCw } from "lucide-react";
import { useAccess } from "./access";
import {
  beijingSaleTime, calendarFor, checkPrompt, emptyWatch, maxOffset, platforms, readWatch, safeSource, safeWatchPoster,
  statusText, suggestedOffsets, validateWatch, watchLink, watchPrefix, writeWatch,
  type WatchDraft, type WatchItem,
} from "./ticketWatch";
import "./ticketWatch.css";
import { PlatformLogo } from "./TicketPlatform";
import { SemanticLabel } from "./ui/SemanticLabel";
import { createDraftsFromText, detectTicketingPlatform, getDamaiItemId } from "./importers";
import { sourceLabels, type EventRecord, type ImportDraft } from "./domain";
import { linkedRecord } from "./storage";
import { ticketWatchAccountEnabled, type AccountTicketWatch } from "./accountTicketWatch";
import { openAccountTicketWatch, readAccountPurchase } from "./infrastructure/supabase/accountTicketWatchClient";

export function TicketWatchPage() {
  const { mode, user, leaveGuest } = useAccess();
  const scope = mode === "account" && user?.id ? "account:" + user.id : mode === "device" ? "device" : "";
  if (!scope) return <main className="ticket-watch">
    <a href={watchLink(location.href, false)}>返回现场记</a>
    <h1>演出待抢票</h1>
    <p>登录或打开本机档案后查看清单。</p>
    {mode === "guest" && <button type="button" onClick={leaveGuest}>退出访客模式</button>}
  </main>;
  const url = new URL(location.href);
  const cloud = ticketWatchAccountEnabled && mode==="account" && url.searchParams.get("watchLocal")!=="1";
  if (cloud) url.searchParams.set("watchLocal","1");
  else url.searchParams.delete("watchLocal");
  return <TicketWatchWorkspace key={scope+":"+cloud} scope={scope} cloud={cloud}
    switchUrl={ticketWatchAccountEnabled && mode==="account" ? url.href : undefined}/>;
}

const offsetLabel = (value: number) => value === 1440 ? "提前 1 天" : "提前 " + value + " 分钟";

function WatchPoster({src, title}: {src?:string; title:string}) {
  const url=safeWatchPoster(src);
  const [failed,setFailed]=useState("");
  return <div className="ticket-watch-art">
    {url && failed!==url
      ? <img src={url} alt={title+"海报"} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>setFailed(url)}/>
      : <span><ImageIcon size={18} aria-hidden="true"/>{url?"海报暂不可用":"暂无海报"}</span>}
  </div>;
}

function PurchaseSummary({ id, scope, cloud }: { id: string; scope: string; cloud:boolean }) {
  const [purchase,setPurchase] = useState<Pick<EventRecord,"sourceChannel"|"date"|"time"|"price">>();
  useEffect(()=>{
    let active=true;
    const refresh = async()=>{
      try {

        const owner=scope === "device" ? "device-local" : scope.slice(8).toLowerCase();
        const linked=cloud ? await readAccountPurchase(owner,id).catch(()=>linkedRecord(id,owner)) : await linkedRecord(id,owner);
        if (!active) return;
        if (!linked || linked.deletedAt) { setPurchase(undefined); return; }
        const { sourceChannel, date, time, price } = linked;
        setPurchase({ sourceChannel, date, time, price });
      } catch { if (active) setPurchase(undefined); }
    };
    void refresh();
    window.addEventListener("focus",refresh);
    return ()=>{ active=false; window.removeEventListener("focus",refresh); };
  },[id,scope,cloud]);
  if (!purchase) return null;
  return <p className="watch-purchase-summary"><PlatformLogo channel={purchase.sourceChannel}/>
    {sourceLabels[purchase.sourceChannel]} · {purchase.date} {purchase.time}
    {purchase.price != null ? " · ¥"+purchase.price : ""}</p>;
}

function TicketWatchWorkspace({ scope, cloud, switchUrl }: { scope: string; cloud: boolean; switchUrl?:string }) {
  const account=useMemo(()=>cloud?openAccountTicketWatch(scope.slice(8)):null,[cloud,scope]);
  const [cached,setCached]=useState<ReturnType<AccountTicketWatch["state"]>>();
  const [legacy,setLegacy]=useState<WatchItem[] | null>(null);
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
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshFailed, setLastRefreshFailed] = useState(false);
  const [filter, setFilter] = useState<"all" | "archived" | WatchDraft["status"]>("all");

  function reload() {
    try {
      setCached(account?.state());
      setItems(account ? account.items() : readWatch(localStorage, scope));
      setStorageAvailable(true);
    } catch {
      setStorageAvailable(false);
      setError("无法访问此浏览器的本地存储。");
    }
  }
  useEffect(() => {
    active.current = true;
    reload();
    if (account) void syncAccount(false);
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(watchPrefix(scope)) || event.key === account?.key) reload();
    };
    window.addEventListener("storage", onStorage);
    return () => { active.current = false; window.removeEventListener("storage", onStorage); };
  }, [scope, account]);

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
      url.searchParams.set("fromWatch",account ? "account" : "1");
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
      if (!info || !(info.date || info.venue || info.tiers?.length || info.saleTime || safeWatchPoster(info.posterUrl) || info.importConfidence >= 0.5))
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
      posterUrl:safeWatchPoster(info.posterUrl) || prev.posterUrl,
      ...(info.saleTime && beijingSaleTime(info.saleTime) ? { saleTime:info.saleTime, status:"scheduled" as const } : {}),
    } : prev);
    setPreview(null);
    setFeedback("已填入表单，核对后保存。");
  }

  function change<K extends keyof WatchDraft>(key: K, value: WatchDraft[K]) {
    setDraft(previous => previous ? { ...previous, [key]: value } : previous);
  }

  async function syncAccount(send: boolean) {
    if (!account || writePending.current) return;
    writePending.current=true;
    setBusy(true);
    setRefreshing(true);
    setError("");
    try {
      if (send) await account.retry();
      await account.refresh();
      if (active.current) setLastRefreshFailed(false);
      if (send && active.current) setFeedback("已读取账号清单。");
    } catch(err) {
      if (active.current) {
        setLastRefreshFailed(true);
        setError(err instanceof Error ? err.message : "未能连接待抢云端。");
      }
    } finally {
      writePending.current=false;
      if(active.current) { reload(); setBusy(false); setRefreshing(false); }
    }
  }

  async function pushAndReport() {
    if (!account) return false;
    try { await account.retry(); return true; }
    catch(failure) {
      setError(failure instanceof Error ? failure.message : "云端未确认，改动保留在此浏览器。");
      return false;
    }
  }

  async function importOne(item:WatchItem) {
    if (!account || writePending.current) return;
    writePending.current=true;
    setBusy(true);
    setError("");
    try {
      const state=account.state();
      if(state.rows.some(row=>row.id===item.id) || state.queue.some(row=>row.id===item.id)) {
        throw Error("该条已存在于账号清单或已有待同步改动，本机原记录未移动。");
      }
      await account.save(item.id,null,{...item,revision:crypto.randomUUID()});
      await pushAndReport();
      setLegacy(readWatch(localStorage,scope));
    } catch(err) {
      setError(err instanceof Error ? err.message : "导入未完成，本机原件仍在。");
    } finally {writePending.current=false; if(active.current){setBusy(false);reload();}}
  }

  async function keepRemote(id:string) {
    if(!account || writePending.current)return;
    writePending.current=true;
    setBusy(true);
    try {
      await account.refresh();
      await account.abandonConflict(id);
      setError("");
    } catch(err) {setError(err instanceof Error?err.message:"无法确认云端版本。");}
    finally {writePending.current=false; if(active.current){setBusy(false);reload();}}
  }

  const lockedWrite = (id: string, expectedRevision: string | null, value: WatchItem | null) => {
    if (account) return account.save(id,expectedRevision,value);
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
      if (account) {
        await pushAndReport();
        const pending=account.state().queue.find(op=>op.id===id);
        setFeedback(pending ? "改动已留在此浏览器，等待云端确认。" : "已保存到账号清单。");
      } else setFeedback("已保存到此浏览器。");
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
      if (account) {
        await pushAndReport();
        setFeedback(account.state().queue.some(op=>op.id===item.id)
          ? "删除改动仍待云端确认。" : "已从账号清单删除。");
      } else setFeedback("已删除。已导入的日历提醒需在日历中单独删除。");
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

  const visible = items.filter(item => filter === "all" || (item.archivedId || item.closed ? filter === "archived" : item.status === filter));
  const queue=cached?.queue ?? [];
  const hasConflict=queue.some(op=>op.conflict);
  return <main className="ticket-watch">
    <header className="ticket-watch-head">
      <a className="ticket-watch-back" href={watchLink(location.href,false)}><ArrowLeft size={16} aria-hidden="true"/> 返回现场记</a>
      <h1>演出待抢票</h1>
      <div className="ticket-watch-head-actions">
        {account && <button type="button" className="ticket-watch-refresh" aria-label="刷新账号清单" title="刷新账号清单" disabled={busy} onClick={()=>void syncAccount(false)}><RefreshCw size={16} aria-hidden="true" className={refreshing?"is-refreshing":undefined}/></button>}
        <button type="button" className="ticket-watch-primary" disabled={!storageAvailable || busy || Boolean(account && !cached?.verified)} onClick={() => edit(null)}><Plus size={15} aria-hidden="true"/>新增待抢票</button>
      </div>
    </header>
    <div className="ticket-watch-control-bar">
      <label className="ticket-watch-filter">筛选状态 <select value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
        <option value="all">全部状态</option>{Object.entries(statusText).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="archived">已抢到</option>
      </select></label>
      <span className="ticket-watch-count">{visible.length} 条</span>
      <div className="ticket-watch-account-status" aria-live="polite">
        <span>{account ? refreshing?"正在刷新":lastRefreshFailed?(cached?.verified?"刷新失败，显示本机缓存":"清单读取失败"):cached?.verified?"已读取账号清单，可离线编辑。":"尚未读取账号清单。" : "本机清单"}</span>
        {queue.length>0&&<SemanticLabel tone="attention">{queue.length} 条待云端确认</SemanticLabel>}
      </div>
      {queue.some(op=>!op.conflict)&&<button type="button" disabled={busy} onClick={()=>void syncAccount(true)}>重试待发改动</button>}
      <details className="ticket-watch-tools">
        <summary>清单设置</summary>
        <div className="ticket-watch-tools-panel">
          <p>{account?"清单同步至 App；海报和代抢备注仅本机。":"清单、海报和代抢备注仅本机。"}</p>
          <p>不自动查公告、推送或下单。</p>
          {account&&<button type="button" disabled={busy || !cached?.verified} onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");setLegacy(readWatch(localStorage,scope));}}>预览本机旧清单</button>}
          {switchUrl && <a href={switchUrl}>{account?"打开本机旧清单":"返回账号待抢清单"}</a>}
        </div>
      </details>
    </div>
    {account && (hasConflict || legacy) && <section className="ticket-watch-card ticket-watch-account-review" aria-label="账号同步处理">
      {queue.filter(op=>op.conflict).map(op=><article key={op.id}>
        <p>版本冲突：{op.payload?.name || op.id}</p>
        {op.payload && <details><summary>本机改动</summary>
          <p>{[op.payload.status,op.payload.city,op.payload.platform,op.payload.saleTime].filter(Boolean).join(" · ")}</p>
          <p>{op.payload.sourceUrl}</p></details>}
        <button type="button" disabled={busy} onClick={()=>void keepRemote(op.id)}>放弃此改动，保留云端</button>
      </article>)}
      {legacy && <section aria-label="本机旧清单预览">
        <h2>本机旧清单预览</h2><p>逐条导入；保留原件，不重复添加。</p>
        {legacy.filter(item=>!item.archivedId && !item.closed).map(item=><p key={item.id}>{item.name}{" "}
          <button type="button" disabled={busy || !!cached?.rows.some(row=>row.id===item.id) ||
            !!cached?.queue.some(row=>row.id===item.id)} onClick={()=>void importOne(item)}>导入这条</button></p>)}
        <button type="button" onClick={()=>setLegacy(null)}>关闭预览</button>
      </section>}
    </section>}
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
        <label>来源链接 <input type="url" required={draft.sourceKind === "official"} maxLength={2048} placeholder="https://…" value={draft.sourceUrl} onChange={e => { request.current++; setReading(false); setPreview(null); setDraft({...draft,sourceUrl:e.target.value,sourceKind:"unverified",posterUrl:undefined}); }} /></label>
        <button type="button" disabled={!draft.sourceUrl.trim() || reading} onClick={()=>void readListing()}>{reading ? "正在读取…" : "读取大麦链接"}</button>
        {draft.status === "scheduled" && <label>开票时间（北京时间） <input type="datetime-local" required value={draft.saleTime} onChange={e => change("saleTime", e.target.value)} /></label>}
      </div>
      {preview && <section aria-label="上架信息预览" className="ticket-watch-preview">
        {safeWatchPoster(preview.posterUrl)&&<WatchPoster src={preview.posterUrl} title={preview.title}/>}
        <div>
        <strong>{preview.title}</strong>
        <p>{[preview.city,preview.venue].filter(Boolean).join(" · ")}</p>
        <p>{preview.sessions?.map(s=>s.date+" "+s.time).join("、") || preview.date}</p>
        {!!preview.tiers?.length && <p>票档：¥{preview.tiers.join(" / ¥")}</p>}
        {preview.saleTime && <p>开票：{preview.saleTime.replace("T"," ")}</p>}
        <button type="button" onClick={()=>applyListing(preview)}>应用到本条</button>
        </div>
      </section>}
      {!preview && !!draft.sessions?.length && <SemanticLabel tone="positive">已读取 {draft.sessions.length} 个场次</SemanticLabel>}
      <label>代抢备注（仅本地） <textarea rows={3} maxLength={1000} value={draft.assistance} onChange={e => change("assistance", e.target.value)} /></label>
      <fieldset>
        <legend>开票提醒（导出到日历）</legend>
        <div className="ticket-watch-options">
          {suggestedOffsets.map(o => <label key={o}><input type="checkbox" checked={draft.offsets.includes(o)} onChange={e => change("offsets", e.target.checked ? [...draft.offsets, o] : draft.offsets.filter(n => n !== o))} />{offsetLabel(o)}</label>)}
        </div>
        <label>自定义提前分钟数 <input value={customOffsets} placeholder="例如 60, 5" onChange={e => setCustomOffsets(e.target.value)} /></label>
        <small>1–{maxOffset} 分钟，逗号分隔</small>
      </fieldset>
      <div className="ticket-watch-options"><button className="ticket-watch-primary" type="submit" disabled={!storageAvailable || busy || reading}>保存</button><button type="button" disabled={busy} onClick={() => { request.current++; setDraft(null); setEditing(null); setError(""); }}>取消</button></div>
    </form>}
    {storageAvailable && !visible.length && !refreshing && <p className="ticket-watch-empty">{items.length ? "没有符合筛选条件的记录。" : "还没有待抢票记录。"}</p>}
    <div className="ticket-watch-list">
      {visible.map(item => {
        const source = safeSource(item.sourceUrl);
        const time = beijingSaleTime(item.saleTime);
        const pending=cached?.queue.some(op=>op.id===item.id);
        return <article className="ticket-watch-card ticket-watch-event" key={item.id}>
          <WatchPoster src={item.posterUrl} title={item.name}/>
          <div className="ticket-watch-event-copy">
          <div className="ticket-watch-item-head"><h2>{item.name}</h2><SemanticLabel state={pending?"pending":item.archivedId?"archived":item.closed?"closed":item.status} tone={pending?"attention":item.archivedId?"positive":item.closed?"neutral":item.status==="scheduled"?"accent":item.status==="announced"?"attention":"neutral"}>{pending ? "待云端确认" : item.archivedId ? "已抢到" : item.closed ? "已关闭" : statusText[item.status]}</SemanticLabel></div>
          {item.archivedId && !pending ? <PurchaseSummary id={item.archivedId} scope={scope} cloud={cloud}/> : (
            <p><PlatformLogo channel={item.platform}/>{[item.artist!==item.name&&item.artist, item.city, item.customPlatform || item.platform, item.venue].filter(Boolean).join(" · ") || "演出信息待补"}</p>
          )}
          {!item.closed && !item.archivedId && item.saleTime && <p>开票：{item.saleTime.replace("T", " ")}（北京时间）</p>}
          {item.assistance && <details className="ticket-watch-assistance"><summary>代抢备注</summary><p>{item.assistance}</p></details>}
          <div className="ticket-watch-options">
            {item.closed || pending ? null : item.archivedId ? <a href={watchLink(location.href,false)}>查看演出档案</a> : <>
              <button type="button" className="ticket-watch-primary" disabled={busy} onClick={()=>promote(item)}>已抢到</button>
              <button type="button" disabled={busy} onClick={() => edit(item)}>编辑</button>
            </>}
            {deleting === item.id ? <>
              <span>删除这条待抢票记录？</span><button type="button" disabled={busy} onClick={() => void remove(item)}>确认删除</button>
              <button type="button" onClick={() => setDeleting("")}>保留</button>
            </> : null}
            {!item.closed && !pending && !item.archivedId && item.status === "scheduled" && time && time > new Date() && <button type="button" onClick={() => exportCalendar(item)}>导出日历提醒</button>}
            {!item.closed && !pending && !item.archivedId && item.status !== "scheduled" && <button type="button" aria-label="复制公告跟踪任务" title="复制公告跟踪任务" onClick={() => void copyPrompt(item)}>跟踪任务</button>}
            {source && <a href={source} target="_blank" rel="noopener noreferrer" title={item.sourceKind==="official"?"官方来源（手动确认）":"待核实来源"}>来源</a>}
            {deleting!==item.id&&<button type="button" className="ticket-watch-delete" disabled={pending} onClick={() => setDeleting(item.id)}>删除</button>}
          </div>
          </div>
        </article>;
      })}
    </div>
  </main>;
}
