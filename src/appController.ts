import { useEffect, useMemo, useRef, useState } from "react";
import type { AppSettings, EventRecord, MediaAsset } from "./domain";
import { defaultSettings } from "./domain";
import { nowIso } from "./media";
import {
  currentStorageScope,
  captureStorageScope,
  deleteRecord,
  loadRecordsWithMigration,
  readSettings,
  replaceAllRecords,
  saveRecord,
  storageHealth,
  writeSettings,
} from "./storage";
import {
  autoSyncAll,
  friendlySupabaseErrorMessage,
  hasAccountCloudConfig,
  hasPersonalCloudConnection,
  hasSupabaseConfig,
  purgeRecordFromSupabase,
  purgeTextBackupFromAccount,
  recordPageView,
  refreshSignedMediaUrls,
  restorePersonalCloudMedia,
  saveUserProfileBinding,
  signInStorageWithAccount,
  syncAfterLogin,
} from "./supabase";
import type { PersonalCloudRecoveryStatus, SyncConflict } from "./supabase";
import { makeGuestSettings, useAccess } from "./access";
import type { AppRoute } from "./experience";
import { seedRecords } from "./seeds";
import { preloadRecordMedia, captureMediaCacheScope } from "./mediaCache";
import { mergeRefreshedMedia } from "./signed-media-lifecycle.mjs";

const MEDIA_REFRESH_INTERVAL = 6 * 60 * 60 * 1000;
const MEDIA_REFRESH_EVENT = "live-memory:cloud-media-refresh";
const REMOTE_CHECK_INTERVAL = 5 * 60 * 1000;

function recordFingerprint(records: EventRecord[]) {
  return records.map((record) => `${record.id}:${record.updatedAt}:${record.deletedAt || ""}`).join("|");
}

function mediaFingerprint(records: EventRecord[]) {
  return records.flatMap((record) => record.media.map((asset) => `${asset.id}:${asset.src}:${asset.storagePath || ""}`)).join("|");
}

function mediaPathFingerprint(records: EventRecord[]) {
  return records.flatMap((record) => record.media.filter((asset) => asset.storagePath).map((asset) => `${record.id}:${asset.id}:${asset.storagePath}`)).join("|");
}

export function autoSyncFingerprint(records: EventRecord[], settings: AppSettings) {
  const recordPart = recordFingerprint(records);
  const mediaPart = records.flatMap((record) => record.media.map((asset) =>
    `${record.id}:${asset.id}:${asset.storagePath || (asset.src.startsWith("data:") ? "local-data" : asset.src)}`,
  )).join("|");
  const cloudPart = [
    hasPersonalCloudConnection(settings) ? "personal" : "",
    settings.supabase.url.trim(),
    settings.supabase.ownerKey ? "connected" : "",
    settings.supabase.syncMedia ? "media" : "text",
    hasAccountCloudConfig(settings) ? "account" : "",
  ].join(":");
  return `${recordPart}::${mediaPart}::${cloudPart}`;
}

function guestDemoRecords(): EventRecord[] {
  return seedRecords.map((record) => ({
    ...record,
    artists: [...record.artists],
    lineup: record.lineup.map((item) => ({ ...item })),
    media: record.media.map((asset) => ({ ...asset })),
    companions: [...record.companions],
    tags: [...record.tags],
    setlist: [...record.setlist],
    colors: [...record.colors],
  }));
}

export function useAppController() {
  const access = useAccess();
  const isGuest = access.mode === "guest";
  const [records, setRecordState] = useState<EventRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [route, setRoute] = useState<AppRoute>("archive");
  const [selected, setSelected] = useState<EventRecord | null>(null);
  const [editing, setEditing] = useState<EventRecord | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [zoomMedia, setZoomMedia] = useState<MediaAsset | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflict[]>([]);
  const [cloudRecoveryNotice, setCloudRecoveryNotice] = useState("");
  const [personalCloudStatus, setPersonalCloudStatus] = useState<PersonalCloudRecoveryStatus>("not-configured");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const initialized = useRef(false);
  const activeControllerScope = useRef<string | null>(null);
  const lastSyncFingerprint = useRef("");
  const toastTimer = useRef<number | null>(null);
  const recordsRef = useRef<EventRecord[]>([]);
  const mediaRefreshInFlight = useRef<symbol|null>(null);
  const mediaConnectionRef=useRef("");
  mediaConnectionRef.current=JSON.stringify([settings.supabase.url,settings.supabase.anonKey,settings.supabase.ownerKey,settings.supabase.mediaBucket,settings.supabase.syncMedia]);
  const lastMediaRefreshAt = useRef(0);
  const lastRemoteCheckAt = useRef(0);
  const syncOperationInFlight = useRef(false);
  const personalCloudRecoveryInFlight = useRef(false);

  function setRecords(next: EventRecord[] | ((current: EventRecord[]) => EventRecord[])) {
    setRecordState((current) => {
      const resolved = typeof next === "function" ? next(current) : next;
      recordsRef.current = resolved;
      return resolved;
    });
  }

  useEffect(() => {
    let active = true;
    const sessionScope = currentStorageScope();
    initialized.current = false;
    if (activeControllerScope.current !== sessionScope) {
      activeControllerScope.current = sessionScope;
      // Never retain another account's record details, draft or visible results.
      recordsRef.current = [];
      setRecordState([]);
      setSettings(defaultSettings);
      setSelected(null);
      setEditing(null);
      setImportOpen(false);
      setZoomMedia(null);
      setSyncConflicts([]);
      setCloudRecoveryNotice("");
    }
    // Invalidate requests from the previous account before new hydration.
    syncOperationInFlight.current = false;
    mediaRefreshInFlight.current = null;
    personalCloudRecoveryInFlight.current = false;
    lastMediaRefreshAt.current = 0;
    lastRemoteCheckAt.current = 0;
    lastSyncFingerprint.current = "";
    setSyncing(false);

    if (isGuest) {
      const demoRecords = guestDemoRecords();
      const guestSettings = makeGuestSettings();
      recordsRef.current = demoRecords;
      setRecordState(demoRecords);
      setSettings(guestSettings);
      void preloadRecordMedia(demoRecords);
      lastSyncFingerprint.current = recordFingerprint(demoRecords);
      initialized.current = true;
      return () => { active = false; };
    }

    Promise.all([loadRecordsWithMigration(), Promise.resolve(readSettings())])
      .then(([loadedRecords, loadedSettings]) => {
        if (!active || currentStorageScope() !== sessionScope) return;

        // Local-first hydration: IndexedDB and the persistent media cache are the
        // first paint. Cloud reconciliation must never block already-available posters.
        const localSettings = access.user
          ? writeSettings({ ...loadedSettings, onboardingComplete: true })
          : loadedSettings;
        recordsRef.current = loadedRecords;
        setRecordState(loadedRecords);
        setSettings(localSettings);
        void preloadRecordMedia(loadedRecords);
        lastSyncFingerprint.current = "";

        if (!access.user) {
          initialized.current = true;
          return;
        }

        syncOperationInFlight.current = true;
        setSyncing(true);
        void syncAfterLogin(localSettings, loadedRecords)
          .then(async (initialSync) => {
            if (!active || currentStorageScope() !== sessionScope) return;
            const nextRecords = initialSync.records;
            const nextSettings = writeSettings({ ...initialSync.settings, onboardingComplete: true });
            const loadedActiveCount = loadedRecords.filter((record) => !record.deletedAt).length;
            const nextActiveCount = nextRecords.filter((record) => !record.deletedAt).length;
            setPersonalCloudStatus(initialSync.personalCloudStatus);
            if (initialSync.personalCloudStatus === "reconnect-needed") {
              setCloudRecoveryNotice("个人云端连接尚未恢复，已继续使用本机档案与图片缓存；系统会在当前页面自动重试。");
            } else if (nextActiveCount > loadedActiveCount) {
              setCloudRecoveryNotice(`已从云端恢复 ${nextActiveCount - loadedActiveCount} 条其他设备记录。`);
            }
            await replaceAllRecords(nextRecords);
            if (!active || currentStorageScope() !== sessionScope) return;
            setRecords(nextRecords);
            setSettings(nextSettings);
            void preloadRecordMedia(nextRecords);
          })
          .catch((error) => {
            if (!active || currentStorageScope() !== sessionScope) return;
            setCloudRecoveryNotice("云端同步暂未完成，当前继续使用本机档案与已缓存图片。");
            console.warn("Initial cloud sync deferred", error);
          })
          .finally(() => {
            if (!active || currentStorageScope() !== sessionScope) return;
            syncOperationInFlight.current = false;
            setSyncing(false);
            initialized.current = true;
          });
      })
      .catch((error) => {
        if (!active || currentStorageScope() !== sessionScope) return;
        setToast(friendlySupabaseErrorMessage(error, "本机记录加载失败"));
        initialized.current = true;
      });
    return () => { active = false; };
  }, [access.mode, access.user, isGuest]);

  const activeRecords = useMemo(() => records.filter((record) => !record.deletedAt), [records]);
  const trashRecords = useMemo(() => records.filter((record) => Boolean(record.deletedAt)), [records]);
  const health = useMemo(() => storageHealth(records, settings), [records, settings]);
  const cloudMediaPaths = useMemo(() => mediaPathFingerprint(records), [records]);

  function flash(message: string) {
    if (!message) return;
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2800);
  }

  useEffect(() => () => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
  }, []);

  async function recoverPersonalCloud(silent = false) {
    if (isGuest || !access.user || settings.storageMode !== "supabase" || !hasSupabaseConfig(settings)) {
      setPersonalCloudStatus("not-configured");
      return false;
    }
    if (hasPersonalCloudConnection(settings) && personalCloudStatus === "connected") return true;
    if (personalCloudRecoveryInFlight.current) return false;
    personalCloudRecoveryInFlight.current = true;
    const recoveryScope = currentStorageScope();
    setPersonalCloudStatus("reconnect-needed");
    const delays = [0, 650, 1800];
    let lastError: unknown = null;
    try {
      for (const delay of delays) {
        if (delay) await new Promise((resolve) => window.setTimeout(resolve, delay));
        try {
          const connected = await signInStorageWithAccount(settings);
          if (currentStorageScope() !== recoveryScope) return false;
          const connectedSettings = writeSettings(connected.settings);
          let nextRecords = recordsRef.current;
          if (connectedSettings.supabase.syncMedia) {
            const restored = await restorePersonalCloudMedia(connectedSettings, nextRecords);
            if (currentStorageScope() !== recoveryScope) return false;
            nextRecords = restored.records;
            await replaceAllRecords(nextRecords);
            if (currentStorageScope() !== recoveryScope) return false;
            setRecords(nextRecords);
            void preloadRecordMedia(nextRecords);
            lastMediaRefreshAt.current = Date.now();
          }
          setSettings(connectedSettings);
          setPersonalCloudStatus("connected");
          setCloudRecoveryNotice(connectedSettings.supabase.syncMedia ? "个人云端已经自动恢复，海报与图片引用已重新载入。" : "个人云端已经自动恢复。");
          if (!silent) flash("个人云端已恢复");
          return true;
        } catch (error) {
          lastError = error;
        }
      }
      if (currentStorageScope() !== recoveryScope) return false;
      setPersonalCloudStatus("reconnect-needed");
      if (!silent && lastError) flash(friendlySupabaseErrorMessage(lastError, "个人云端恢复失败"));
      return false;
    } finally {
      if (currentStorageScope() === recoveryScope) personalCloudRecoveryInFlight.current = false;
    }
  }

  useEffect(() => {
    if (isGuest || !access.user || settings.storageMode !== "supabase" || !hasSupabaseConfig(settings) || personalCloudStatus === "connected") return;
    const retryPersonalCloud = () => void recoverPersonalCloud(true);
    const initial = window.setTimeout(retryPersonalCloud, 1200);
    const retryInterval = window.setInterval(retryPersonalCloud, 60_000);
    const onOnline = () => void recoverPersonalCloud(true);
    // Window focus / foregrounding is not a connectivity signal. Retry on a
    // bounded timer or when the browser actually comes back online instead.
    window.addEventListener("online", onOnline);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(retryInterval);
      window.removeEventListener("online", onOnline);
    };
  }, [access.user, isGuest, personalCloudStatus, settings.storageMode, settings.supabase.anonKey, settings.supabase.url]);

  useEffect(() => {
    if (!initialized.current || isGuest || !access.user || editing || syncing || syncOperationInFlight.current || records.length === 0) return;
    if (!hasAccountCloudConfig(settings) && !hasPersonalCloudConnection(settings)) return;
    const fingerprint = autoSyncFingerprint(records, settings);
    if (lastSyncFingerprint.current === fingerprint) return;
    const syncScope = currentStorageScope();
    const timer = window.setTimeout(() => {
      if (currentStorageScope() !== syncScope) return;
      lastSyncFingerprint.current = fingerprint;
      syncOperationInFlight.current = true;
      setSyncing(true);
      autoSyncAll(settings, recordsRef.current)
        .then(async (result) => {
          if (currentStorageScope() !== syncScope) return;
          setSyncConflicts(result.conflicts);
          const nextFingerprint = autoSyncFingerprint(result.records, settings);
          if (nextFingerprint !== fingerprint) {
            await replaceAllRecords(result.records);
            if (currentStorageScope() !== syncScope) return;
            setRecords(result.records);
          }
          lastSyncFingerprint.current = nextFingerprint;
          const syncedSettings = writeSettings({ ...settings, lastSyncAt: nowIso() });
          setSettings(syncedSettings);
          if (result.message) flash(result.message);
        })
        .catch((error) => {
          if (currentStorageScope() !== syncScope) return;
          lastSyncFingerprint.current = "";
          flash(friendlySupabaseErrorMessage(error, "云同步暂时不可用"));
        })
        .finally(() => {
          if (currentStorageScope() !== syncScope) return;
          syncOperationInFlight.current = false;
          setSyncing(false);
        });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [access.user, editing, isGuest, records, settings, syncing]);

  useEffect(() => {
    if (isGuest || !access.user || !hasPersonalCloudConnection(settings) || !settings.supabase.syncMedia || !cloudMediaPaths) return;
    let cancelled = false;
    const mediaScope = currentStorageScope();

    async function refresh(force = false, storagePath?: string) {
      if (mediaRefreshInFlight.current) return;
      if (!force && lastMediaRefreshAt.current && Date.now() - lastMediaRefreshAt.current < MEDIA_REFRESH_INTERVAL) return;
      const token=Symbol("media-refresh");
      mediaRefreshInFlight.current=token;
      const scopeCurrent=captureMediaCacheScope(),connection=mediaConnectionRef.current;
      const valid=()=>!cancelled&&scopeCurrent()&&currentStorageScope()===mediaScope&&mediaConnectionRef.current===connection&&mediaRefreshInFlight.current===token;
      const snapshot = recordsRef.current;
      try {
        const next = await refreshSignedMediaUrls(settings, snapshot, { force, storagePath });
        if (cancelled || currentStorageScope() !== mediaScope || !valid()) return;
        lastMediaRefreshAt.current = Date.now();
        // Signed links are ephemeral. Never persist an old full archive after
        // an asynchronous media request; merge only still-matching assets.
        setRecords(current=>scopeCurrent()&&currentStorageScope()===mediaScope&&mediaConnectionRef.current===connection?mergeRefreshedMedia(current,snapshot,next):current);
      } catch (error) {
        if (force && valid()) flash(friendlySupabaseErrorMessage(error, "云端图片刷新失败"));
      } finally {
        if(mediaRefreshInFlight.current===token)mediaRefreshInFlight.current=null;
      }
    }

    void refresh(false);
    const interval = window.setInterval(() => void refresh(false), MEDIA_REFRESH_INTERVAL);
    const onOnline = () => void refresh(false);
    const onMediaError = (event: Event) => {
      const storagePath = (event as CustomEvent<{ storagePath?: string }>).detail?.storagePath;
      void refresh(true, storagePath);
    };
    // Returning from a background tab must not rotate media URLs or repaint every
    // image. Refresh only on the long interval, reconnect, or an actual media error.
    window.addEventListener("online", onOnline);
    window.addEventListener(MEDIA_REFRESH_EVENT, onMediaError);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("online", onOnline);
      window.removeEventListener(MEDIA_REFRESH_EVENT, onMediaError);
    };
  }, [access.user, cloudMediaPaths, isGuest, settings.supabase.anonKey, settings.supabase.mediaBucket, settings.supabase.ownerKey, settings.supabase.syncMedia, settings.supabase.url]);

  useEffect(() => {
    if (isGuest || !access.user || (!hasAccountCloudConfig(settings) && !hasPersonalCloudConnection(settings))) return;
    const check = () => { if (document.visibilityState === "visible") void checkRemoteUpdates(true); };
    const initial = window.setTimeout(check, 1800);
    const interval = window.setInterval(check, REMOTE_CHECK_INTERVAL);
    const onOnline = () => void checkRemoteUpdates(false);
    // Focus/visibility changes are not data changes. Do not rebuild archive/map
    // state merely because the user switched windows or returned to the tab.
    window.addEventListener("online", onOnline);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
      window.removeEventListener("online", onOnline);
    };
  }, [access.user, isGuest, settings.supabase.ownerKey, settings.supabase.url]);

  const pageViewEnabled = !isGuest && Boolean(access.user) && hasAccountCloudConfig(settings);
  useEffect(() => {
    if (!pageViewEnabled) return;
    recordPageView(route, document.referrer || undefined).catch(() => undefined);
  }, [access.user?.id, pageViewEnabled, route]);

  async function runCloudSync(label: string, silent = false) {
    if (isGuest) { if (!silent) flash("示例模式无需云同步"); return false; }
    if (!access.user || (!hasAccountCloudConfig(settings) && !hasPersonalCloudConnection(settings))) { if (!silent) flash("尚未连接可用云端"); return false; }
    if (syncOperationInFlight.current) return false;
    syncOperationInFlight.current = true;
    setSyncing(true);
    const syncScope = currentStorageScope();
    const before = recordFingerprint(recordsRef.current);
    try {
      const result = await autoSyncAll(settings, recordsRef.current);
      if (currentStorageScope() !== syncScope) return false;
      setSyncConflicts(result.conflicts);
      const changed = recordFingerprint(result.records) !== before || mediaFingerprint(result.records) !== mediaFingerprint(recordsRef.current);
      if (changed) {
        await replaceAllRecords(result.records);
        if (currentStorageScope() !== syncScope) return false;
        setRecords(result.records);
        void preloadRecordMedia(result.records);
      }
      const syncedSettings = writeSettings({ ...settings, lastSyncAt: nowIso() });
      setSettings(syncedSettings);
      lastSyncFingerprint.current = autoSyncFingerprint(result.records, syncedSettings);
      if (!silent) flash(changed ? `${label}：已合并其他设备更新` : `${label}：当前已是最新`);
      return changed;
    } catch (error) {
      if (!silent && currentStorageScope() === syncScope) flash(friendlySupabaseErrorMessage(error, `${label}失败`));
      return false;
    } finally {
      if (currentStorageScope() === syncScope) {
        syncOperationInFlight.current = false;
        setSyncing(false);
      }
    }
  }

  async function syncNow() {
    return runCloudSync("立即同步");
  }

  async function checkRemoteUpdates(silent = false) {
    if (silent && lastRemoteCheckAt.current && Date.now() - lastRemoteCheckAt.current < REMOTE_CHECK_INTERVAL) return false;
    lastRemoteCheckAt.current = Date.now();
    const changed = await runCloudSync("检查其他设备更新", silent);
    if (changed && silent) flash("已自动合并其他设备的新记录");
    return changed;
  }

  async function refreshCloudMedia() {
    if (isGuest) { flash("示例模式没有云端图片"); return false; }
    if (!hasPersonalCloudConnection(settings) || !settings.supabase.syncMedia) { flash("当前未开启个人云端图片同步"); return false; }
    if (mediaRefreshInFlight.current) return false;
    const token=Symbol("manual-media-refresh");
    mediaRefreshInFlight.current=token;
    const refreshScope = currentStorageScope();
    const scopeCurrent=captureMediaCacheScope(),connection=mediaConnectionRef.current;
    const valid=()=>scopeCurrent()&&currentStorageScope()===refreshScope&&mediaConnectionRef.current===connection&&mediaRefreshInFlight.current===token;
    const snapshot = recordsRef.current;
    try {
      const next = await refreshSignedMediaUrls(settings, snapshot, { force: true });
      if (currentStorageScope() !== refreshScope) return false;
      if(!valid())return false;
      lastMediaRefreshAt.current = Date.now();
      setRecords(current=>scopeCurrent()&&currentStorageScope()===refreshScope&&mediaConnectionRef.current===connection?mergeRefreshedMedia(current,snapshot,next):current);
      flash("云端图片链接已刷新");
      return true;
    } catch (error) {
      if (valid()) flash(friendlySupabaseErrorMessage(error, "云端图片刷新失败"));
      return false;
    } finally {
      if(mediaRefreshInFlight.current===token)mediaRefreshInFlight.current=null;
    }
  }

  async function persistRecord(record: EventRecord) {
    const nextRecord = { ...record, updatedAt: nowIso() };
    const currentScope=captureStorageScope();
    const saved = isGuest ? nextRecord : await saveRecord(nextRecord);
    if(!currentScope())throw Error("账号存储会话已变更");
    setRecords((current) => currentScope()?current.filter((item) => item.id !== saved.id).concat(saved):current);
    setSelected(saved);
    setEditing(null);
    flash(isGuest ? "已更新示例（关闭页面后不会保留）" : "已保存");
    return saved;
  }

  async function moveToTrash(record: EventRecord) {
    const nextRecord = { ...record, deletedAt: nowIso(), updatedAt: nowIso() };
    const currentScope=captureStorageScope();
    const saved = isGuest ? nextRecord : await saveRecord(nextRecord);
    if(!currentScope())throw Error("账号存储会话已变更");
    setRecords((current) => currentScope()?current.filter((item) => item.id !== saved.id).concat(saved):current);
    setSelected(null);
    flash(isGuest ? "已从当前示例中移除" : "已移入回收站");
  }

  async function restoreRecord(record: EventRecord) {
    const nextRecord = { ...record, deletedAt: undefined, updatedAt: nowIso() };
    const currentScope=captureStorageScope();
    const saved = isGuest ? nextRecord : await saveRecord(nextRecord);
    if(!currentScope())throw Error("账号存储会话已变更");
    setRecords((current) => currentScope()?current.filter((item) => item.id !== saved.id).concat(saved):current);
    flash("记录已恢复");
  }

  async function permanentlyDeleteRecord(record: EventRecord) {
    if (isGuest) {
      setRecords((current) => current.filter((item) => item.id !== record.id));
      flash("已从当前示例中删除");
      return;
    }

    const currentScope=captureStorageScope();
    try {
      if (access.user && hasAccountCloudConfig(settings)) {
        await purgeTextBackupFromAccount(settings, record.id);
      }
      if(!currentScope())return;
      if (settings.storageMode === "supabase" && hasSupabaseConfig(settings)) {
        await purgeRecordFromSupabase(settings, record.id);
      }
      if(!currentScope())return;
      await deleteRecord(record.id);
      if(!currentScope())return;
      setRecords((current) => currentScope()?current.filter((item) => item.id !== record.id):current);
      flash("记录已永久删除");
    } catch (error) {
      if(currentScope())flash(friendlySupabaseErrorMessage(error, "永久删除失败，本机记录已保留；云端可能已部分清理，请核对各数据源"));
    }
  }

  async function updateSettings(next: AppSettings, message = "设置已保存") {
    if (isGuest) {
      setSettings(next);
      flash("示例设置已更新（关闭页面后不会保留）");
      return next;
    }
    const saved = writeSettings(next);
    setSettings(saved);
    if (access.user && hasAccountCloudConfig(saved)) {
      saveUserProfileBinding(saved).catch(() => undefined);
    }
    flash(message);
    return saved;
  }

  async function replaceRecords(next: EventRecord[], message: string) {
    const currentScope=captureStorageScope();
    if (!isGuest) await replaceAllRecords(next);
    if(!currentScope())throw Error("账号存储会话已变更");
    setRecords(current=>currentScope()?next:current);
    flash(message);
  }

  return {
    access,
    isGuest,
    route,
    setRoute,
    records,
    setRecords,
    activeRecords,
    trashRecords,
    settings,
    setSettings,
    health,
    selected,
    setSelected,
    editing,
    setEditing,
    importOpen,
    setImportOpen,
    zoomMedia,
    setZoomMedia,
    syncing,
    syncConflicts,
    setSyncConflicts,
    cloudRecoveryNotice,
    dismissCloudRecoveryNotice: () => setCloudRecoveryNotice(""),
    personalCloudStatus,
    recoverPersonalCloud,
    syncNow,
    checkRemoteUpdates,
    refreshCloudMedia,
    busy,
    setBusy,
    toast,
    flash,
    persistRecord,
    moveToTrash,
    restoreRecord,
    permanentlyDeleteRecord,
    updateSettings,
    replaceRecords,
  };
}

export type AppController = ReturnType<typeof useAppController>;
