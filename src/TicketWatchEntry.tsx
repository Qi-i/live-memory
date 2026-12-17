import { useAccess } from "./access";
import { watchLink } from "./ticketWatch";
import "./ticketWatch.css";

export function TicketWatchEntry() {
  const { mode } = useAccess();
  if (mode !== "account" && mode !== "device") return null;
  return <a className="ticket-watch-entry" href={watchLink(location.href, true)}>待抢票</a>;
}
