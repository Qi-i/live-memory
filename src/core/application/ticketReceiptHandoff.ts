import type {EventRecord} from "../../domain";

const tag=/^[a-f0-9]{64}$/,recordId=/^[A-Za-z0-9_-]{8,100}$/;
export interface ReceiptPointer{ownerScopeTag:string;recordId:string}
export const readReceiptPointer=(hash:string):ReceiptPointer|null=>{
  const m=/^#qi-ticket-v1:([a-f0-9]{64}):([A-Za-z0-9_-]{8,100})$/.exec(hash);
  return m?{ownerScopeTag:m[1],recordId:m[2]}:null;
};
export async function ledgerOwnerTag(owner:string):Promise<string>{
  // Correlation tag, never a credential. The receiving application still
  // uses its own authenticated read; do not send user IDs or bearer tokens.
  if(!owner||owner!==owner.trim().toLowerCase())return "";
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("qiledger-livememory-owner-v1:"+owner));
  return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
export function ledgerReceiptUrl(scopeTag:string,id:string):string|null{
  if(!tag.test(scopeTag)||!recordId.test(id))return null;
  return "https://qiledger.pages.dev/#qi-ticket-v1:"+scopeTag+":"+id;
}
export function exactActiveConcert(rows:readonly Pick<EventRecord,"id"|"category"|"deletedAt">[],intent:ReceiptPointer,actualTag:string):string|null{
  if(!tag.test(actualTag)||actualTag!==intent.ownerScopeTag||!recordId.test(intent.recordId))return null;
  let match:string|null=null;
  for(const row of rows)if(row.id===intent.recordId&&!row.deletedAt){
    if(match||row.category!=="concert")return null;
    match=row.id;
  }
  return match;
}
