// Presentation only: source records and media associations stay unchanged.
export function displayConcertTitle(title:string,city?:string):string {
  const raw=String(title||"");
  const place=String(city||"").trim().replace(/市$/,"");
  if(!place)return raw;
  const match=/\s*[-‐‑–—－]\s*([^\s]+)站\s*$/.exec(raw);
  if(!match||match[1].replace(/市$/,"")!==place)return raw;
  return raw.slice(0,match.index).trimEnd()||raw;
}
