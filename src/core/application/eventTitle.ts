// Presentation only: source records and media associations stay unchanged.
export function displayConcertTitle(title:string,city?:string):string {
  const raw=String(title||"");
  const place=String(city||"").trim().replace(/市$/,"");
  if(!place)return raw;
  // Anchor the known city itself, not a greedy capture after an earlier dash.
  const escaped=place.replace(/[.*+?^$(){}|[\]\\]/g,"\\$&");
  const match=new RegExp("\\s*[-‐‑–—－]\\s*"+escaped+"市?站\\s*$").exec(raw);
  if(!match)return raw;
  return raw.slice(0,match.index).trimEnd()||raw;
}
