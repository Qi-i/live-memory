type WriterMode = "v2" | "v3";
type Cache = Pick<Storage,"getItem"|"setItem"|"removeItem">;

// Cached owner pairing is for local drafts only, never cloud authorization.
const key=(scope:string,endpoint:string)=>"live-memory-local-writer:"+encodeURIComponent(endpoint.trim().toLowerCase())+":"+scope;
const valid=(scope:string)=>/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(scope);
export function rememberLocalWriter(storage:Cache,scope:string,endpoint:string,mode:WriterMode){
  if(!valid(scope)||!endpoint.trim())return;
  try{if(mode==="v3")storage.setItem(key(scope,endpoint),"v3");else storage.removeItem(key(scope,endpoint));}catch{}
}
export function knownLocalWriter(storage:Cache,scope:string,endpoint:string):boolean{
  if(!valid(scope)||!endpoint.trim())return false;
  try{return storage.getItem(key(scope,endpoint))==="v3";}catch{return false;}
}
export function canSaveLocalAccountDraft(scope:string,current:string,sessionUser:string|undefined,verified:boolean):boolean{
  return verified&&valid(scope)&&scope===current&&scope===sessionUser?.toLowerCase();
}
