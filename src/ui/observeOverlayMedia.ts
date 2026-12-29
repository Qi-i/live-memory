/** One watcher shared by detail and editor thumbnails, never by API requests. */
const waiting = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;

function releaseAll() {
  waiting.clear();
  observer?.disconnect();
  observer=undefined;
  if (typeof window!=="undefined") window.removeEventListener("live-memory:media-cache-scope",releaseAll);
}
function stop(element: Element) {
  waiting.delete(element);
  observer?.unobserve(element);
  if (!waiting.size) releaseAll();
}
export function observeOverlayMedia(element: Element, ready: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") { ready(); return () => {}; }
  if (!observer) {
    if (typeof window!=="undefined") window.addEventListener("live-memory:media-cache-scope",releaseAll);
    const current = new IntersectionObserver(entries => {
    if (observer !== current) return;
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const cb = waiting.get(entry.target);
      if (cb) { stop(entry.target); cb(); }
    }
    }, {rootMargin: "160px"});
    observer=current;
  }
  waiting.set(element, ready);
  observer.observe(element);
  return () => { if (waiting.get(element)===ready) stop(element); };
}
