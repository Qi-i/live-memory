import { useState } from "react";
import { useAccess } from "./access";
import { normalizeStatus, type EventRecord } from "./domain";
import { RecordEditor } from "./overlays";
import { blankRecord } from "./seeds";
import { currentStorageScope, linkedRecord } from "./storage";
import { readWatch, watchLink, watchPrefix, writeWatch, type WatchItem } from "./ticketWatch";

function archiveDraft(item: WatchItem): EventRecord {
  const first = item.sessions?.[0];
  return {
    ...blankRecord(), id: "record-" + item.id, title: item.name, artists: item.artist ? [item.artist] : [],
    city: item.city, venue: item.venue || "", date: first?.date || "", time: first?.time || "",
    status: normalizeStatus(undefined, first?.date), sourceUrl: item.sourceUrl, sourceChannel: "",
    price: null, publicPriceRange: item.tiers?.join(" / "),
  };
}

function receive(scope: string) {
  try {
    const message = JSON.parse(sessionStorage.getItem(watchPrefix(scope)+"promotion") || "null");
    const item = readWatch(localStorage,scope).find(i=>i.id===message?.id && i.revision===message.revision);
    if (item && !item.archivedId) return { item, record: archiveDraft(item) };
  } catch { /* Show the recovery link, never open a different record. */ }
  return null;
}

type Props = { onSave: (record: EventRecord) => Promise<unknown> };

export function WatchPromotion({ onSave }: Props) {
  const { mode, user } = useAccess();
  const scope = mode === "account" && user?.id ? "account:" + user.id : mode === "device" ? "device" : "";
  if (!scope || new URLSearchParams(location.search).get("fromWatch") !== "1") return null;
  return <PurchaseForm key={scope} scope={scope} onSave={onSave} />;
}

function PurchaseForm({ scope, onSave }: Props & { scope: string }) {
  const [pending,setPending] = useState(()=>receive(scope));
  const url = new URL(location.href);
  if (url.searchParams.get("fromWatch") !== "1") return null;
  url.searchParams.delete("fromWatch");
  if (!pending) return <p role="alert">待抢记录已更新。<a href={watchLink(url.href,true)}>返回待抢票</a></p>;
  const { item, record } = pending;

  function close() {
    history.replaceState(history.state,"",url.href);
    sessionStorage.removeItem(watchPrefix(scope)+"promotion");
    setPending(null);
  }

  async function submit(next: EventRecord) {
    const expected = scope === "device" ? "device-local" : scope.slice(8).toLowerCase();
    const guard = () => {
      if (currentStorageScope() !== expected) throw Error("档案账号已切换，请重新打开待抢票。");
      if (!readWatch(localStorage,scope).some(i=>i.id===item.id && i.revision===item.revision && !i.archivedId))
        throw Error("待抢记录已变更，请返回清单重新打开。");
    };
    if (!navigator.locks) throw Error("浏览器不支持安全的多标签页保存。");
    await navigator.locks.request(watchPrefix(scope)+item.id,async()=>{
      guard();
      // If a prior save succeeded before localStorage was interrupted,
      // finish linking that exact id without overwriting the archive.
      const existing = await linkedRecord(record.id,expected);
      guard();
      if (existing?.deletedAt) throw Error("该演出在回收站中，请先恢复。");
      if (!existing) await onSave(next);
      guard();
      writeWatch(localStorage,scope,item.id,item.revision,{...item, archivedId:record.id, revision:crypto.randomUUID()});
      close();
    });
  }
  return <RecordEditor record={record} initialOptions={item} onSave={submit} onCancel={close}/>;
}
