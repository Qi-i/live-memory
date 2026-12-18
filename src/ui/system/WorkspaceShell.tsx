import type { ReactNode } from "react";
import { useId, useRef, useState } from "react";
import type { SyncActivity, SyncPresentation } from "../../core/sync/policy";
import { presentSyncActivity } from "../../core/sync/policy";
import "./workspace.css";

export interface StatusHistoryItem {
  id: string;
  time: string;
  activity: SyncActivity;
}

/**
 * Nonblocking status: the center is part of the persistent sidebar, NOT
 * inserted above the main document where it would shift the archive.
 */
export function StatusCenter({
  current,
  history = [],
  demo = false,
}: {
  current: SyncActivity;
  history?: StatusHistoryItem[];
  demo?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const historyId = useId();
  const presentation: SyncPresentation = presentSyncActivity(current);
  const alert = presentation.surface === "attention";
  return (
    <section className={"v3-status-center" + (alert ? " is-attention" : "")} aria-label="数据同步状态">
      <button
        type="button"
        className="v3-status-trigger"
        aria-label="查看同步状态"
        aria-expanded={expanded}
        aria-controls={historyId}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="v3-status-indicator" aria-hidden="true" />
        <span className="v3-status-copy">
          <strong>{demo ? "演示状态中心" : alert ? presentation.label : "数据状态中心"}</strong>
          <small>{demo ? "模拟交互 · 未连接云端" : alert ? "需要处理" : presentation.surface === "silent" ? "本机档案与云端状态" : presentation.label}</small>
        </span>
        <span aria-hidden="true" className="v3-status-chevron">{expanded ? "−" : "+"}</span>
      </button>
      {expanded && (
        <div id={historyId} className="v3-status-history">
          <h3>同步记录</h3>
          <div className={"v3-status-current" + (alert ? " is-attention" : "")} role={alert ? "alert" : "status"}>
            <strong>{demo ? "当前模拟状态" : "当前状态"}</strong><span>{presentation.label}</span>
          </div>
          {history.length ? (
            <ol>
              {history.slice(0, 8).map((entry) => {
                const row = presentSyncActivity(entry.activity);
                return (
                  <li key={entry.id}>
                    <time>{entry.time}</time>
                    <span>{row.label}</span>
                  </li>
                );
              })}
            </ol>
          ) : <p>暂无需要处理的历史记录。</p>}
        </div>
      )}
    </section>
  );
}

/** Space ownership is explicit: shell, persistent sidebar, toolbar, workspace, overlay. */
export function WorkspaceShell({
  brand,
  navigation,
  mobileNavigation,
  account,
  toolbar,
  activity,
  activityHistory,
  children,
  overlay,
  appearance = "liquid",
  demoStatus = false,
  showStatusCenter = true,
  navigationLayout = "sidebar",
  archivePage = false,
}: {
  brand: ReactNode;
  navigation: ReactNode;
  mobileNavigation?: ReactNode;
  account?: ReactNode;
  toolbar: ReactNode;
  activity: SyncActivity;
  activityHistory?: StatusHistoryItem[];
  children: ReactNode;
  overlay?: ReactNode;
  appearance?: "liquid" | "editorial";
  demoStatus?: boolean;
  showStatusCenter?: boolean;
  navigationLayout?: "sidebar" | "top";
  archivePage?: boolean;
}) {
  return (
    <div className="v3-workspace-shell" data-ui-system="v3" data-v3-surface={appearance} data-v3-navigation={navigationLayout} data-archive-page={archivePage||undefined}>
      <aside className="v3-sidebar" aria-label="应用导航">
        <div className="v3-sidebar-brand">{brand}</div>
        <nav className="v3-sidebar-navigation" aria-label="主导航">{navigation}</nav>
        <div className="v3-sidebar-utility">
          {showStatusCenter && <StatusCenter current={activity} history={activityHistory} demo={demoStatus} />}
          {account && <div className="v3-sidebar-account">{account}</div>}
        </div>
      </aside>
      <div className="v3-workspace-column">
        <header className="v3-global-toolbar">
          {navigationLayout === "top" && <div className="v3-top-navigation">
            <div className="v3-sidebar-brand">{brand}</div>
            <nav className="v3-sidebar-navigation" aria-label="主导航">{navigation}</nav>
          </div>}
          {toolbar}
        </header>
        <main className="v3-workspace-content" id="v3-workspace-content">{children}</main>
      </div>
      {mobileNavigation && (
        <nav className="v3-mobile-navigation" aria-label="手机主导航">
          {mobileNavigation}
          {showStatusCenter && <div className="v3-mobile-status"><StatusCenter current={activity} history={activityHistory} demo={demoStatus} /></div>}
        </nav>
      )}
      {overlay && <div className="v3-overlay-host">{overlay}</div>}
    </div>
  );
}

/** Original portrait source remains fully legible; only the frame may crop. */
export function PortraitArtwork({
  src,
  alt,
  caption,
  className = "",
  priority = false,
}: {
  src?: string;
  alt: string;
  caption?: ReactNode;
  className?: string;
  priority?: boolean;
}) {
  return (
    <figure className={"v3-portrait-artwork " + className} title={alt}>
      <div className="v3-portrait-frame">
        {src ? <img
          src={src} alt={alt} loading={priority ? "eager" : "lazy"} decoding={priority ? "sync" : "async"}
          onLoad={(event) => {
            // A real poster's intrinsic portrait ratio determines its frame width.
            // Preserve the entire image instead of letterboxing it into a forced 2:3 box.
            const image = event.currentTarget;
            const ratio = image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : 0;
            if (ratio >= .45 && ratio <= .95) {
              image.closest<HTMLElement>(".v3-portrait-artwork")?.style.setProperty("--v3-portrait-ratio", String(ratio));
            }
          }}
        /> : <span aria-hidden="true">LIVE</span>}
      </div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export interface StagePoster {
  id: string;
  src?: string;
  title: string;
  city?: string;
}

/** Independent horizontal gallery; a portrait is never constrained by a 100px-tall strip. */
export function StageHero({
  eyebrow,
  title,
  description,
  posters,
}: {
  eyebrow: string;
  title: string;
  description: string;
  posters: StagePoster[];
}) {
  const galleryRef = useRef<HTMLDivElement>(null);
  const move = (direction: number) => galleryRef.current?.scrollBy({ left: direction * Math.min(620, galleryRef.current.clientWidth * .77), behavior: "smooth" });
  return (
    <section className="v3-stage-hero">
      <div className="v3-stage-hero-copy">
        <span>{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="v3-stage-hero-media">
        <div className="v3-stage-hero-controls">
          <span>{posters.length} 张现场海报</span>
          <div>
            <button type="button" aria-label="上一组海报" onClick={() => move(-1)}>‹</button>
            <button type="button" aria-label="下一组海报" onClick={() => move(1)}>›</button>
          </div>
        </div>
        <div ref={galleryRef} className="v3-stage-hero-gallery" aria-label="演出海报画廊">
          {posters.length ? posters.map((poster, index) => (
            <PortraitArtwork
              priority={index < 4}
              key={poster.id}
              src={poster.src}
              alt={poster.title + "海报"}
              caption={<><strong>{poster.title}</strong>{poster.city && <small>{poster.city}</small>}</>}
            />
          )) : <p className="v3-stage-hero-empty">没有符合当前条件的海报</p>}
        </div>
      </div>
    </section>
  );
}

/** The map has one geometry owner. The side list and the map always stretch to equal height. */
export function MapSplitPane({
  map,
  list,
  detail,
  className = "",
}: {
  map: ReactNode;
  list: ReactNode;
  detail?: ReactNode;
  className?: string;
}) {
  return (
    <section className={"v3-map-split " + className}>
      <div className="v3-map-stage">
        <div className="v3-map-fill">{map}</div>
        {detail && <div className="v3-map-detail-layer">{detail}</div>}
      </div>
      <aside className="v3-map-side" aria-label="城市与场馆列表">{list}</aside>
    </section>
  );
}

/** Search, view modes and context actions wrap as groups before controls get clipped. */
export function ActionToolbar({
  search,
  modes,
  actions,
}: {
  search: ReactNode;
  modes: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="v3-action-toolbar">
      <div className="v3-toolbar-search">{search}</div>
      <div className="v3-toolbar-modes">{modes}</div>
      {actions && <div className="v3-toolbar-actions">{actions}</div>}
    </div>
  );
}
