import { sourceLabels, type ImportDraft, type SourceChannel } from "./domain";
import "./ticketPlatform.css";

const brands = ["damai","fenwandao","maoyan","ctrip","piaoxingqiu"] as const;

export function PlatformLogo({ channel }: { channel: string }) {
  const id = brands.find(key => key === channel || sourceLabels[key] === channel);
  return id ? <img className="ticket-logo" width={23} height={23} alt=""
    src={import.meta.env.BASE_URL + "ticket-platforms/" + id + (id === "piaoxingqiu" ? ".jpg" : ".png")}
    onError={event => { event.currentTarget.hidden = true; }} key={id} /> : null;
}

export function PurchaseSelect({ value, onChange }: { value: SourceChannel; onChange: (value: SourceChannel) => void }) {
  return <label className="ticket-purchase">购买平台
    <PlatformLogo channel={value} />
    <select aria-label="购买平台" value={value} onChange={e => onChange(e.target.value as SourceChannel)}>
      {Object.entries(sourceLabels).map(([key,name]) => <option key={key} value={key}>{key ? name : "未选择"}</option>)}
    </select>
  </label>;
}

export type TicketOptions = Pick<ImportDraft, "sessions" | "tiers">;

export function TicketChoices({ options, value, onSession, onPrice }: {
  options?: TicketOptions;
  value: Pick<ImportDraft, "date" | "time" | "price">;
  onSession: (session: { date: string; time: string }) => void;
  onPrice: (price: number) => void;
}) {
  if (!options?.sessions?.length && !options?.tiers?.length) return null;
  return <div className="ticket-choices">
    {!!options.sessions?.length && <div role="group" aria-label="演出场次">
      <span>场次</span>{options.sessions.map(session => <button type="button" key={session.date + session.time}
        aria-pressed={value.date === session.date && (value.time || "") === session.time}
        onClick={() => onSession(session)}>{session.date} {session.time}</button>)}
    </div>}
    {!!options.tiers?.length && <div role="group" aria-label="可选票档">
      <span>票档</span>{options.tiers.map(price => <button type="button" key={price}
        aria-pressed={value.price === price} onClick={() => onPrice(price)}>¥{price}</button>)}
    </div>}
  </div>;
}
