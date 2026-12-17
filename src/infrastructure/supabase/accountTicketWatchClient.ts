import { AccountTicketWatch } from "../../accountTicketWatch";
import { normalizeSource } from "../../domain";
import { currentStorageScope } from "../../storage";
import { getAccountClient } from "../../supabase";

export function openAccountTicketWatch(owner:string) {
  const assertOwner=()=>{
    if(currentStorageScope()!==owner) throw Error("待抢账号已切换，请重新打开清单。");
  };
  return new AccountTicketWatch(owner,localStorage,(method,args)=>getAccountClient().rpc(method,args),
    assertOwner,async operation=>{
      assertOwner();
      if(!navigator.locks) throw Error("浏览器不支持安全的多标签页同步。");
      return navigator.locks.request("live-memory-account-watch-v1:"+owner,operation);
    });
}
/** Query only the linked purchase fields, using the existing V3 account RLS. */
type ProjectedPurchase = {date?: unknown; time?: unknown; price?: unknown; source_channel?:unknown};
type Projection = {
  eq(column:string,value:string):Projection;
  is(column:string,value:null):Projection;
  maybeSingle():PromiseLike<{data:ProjectedPurchase|null;error:unknown}>;
};
type PurchaseReader={from(table:string):{select(columns:string):Projection}};

export async function readAccountPurchase(owner:string,id:string) {
  if(currentStorageScope()!==owner) throw Error("待抢账号已切换。");
  const client=getAccountClient() as unknown as PurchaseReader;
  const {data,error}=await client.from("live_memory_v3_secure_records")
    .select("date:payload->>date,time:payload->>time,price:payload->price,source_channel:payload->>sourceChannel")
    .eq("user_id",owner).eq("id",id).is("deleted_at",null).maybeSingle();
  if(error || currentStorageScope()!==owner) throw Error("暂无可读取的购票信息。");
  if(!data) return undefined;
  return {date:String(data.date || ""),time:String(data.time || ""),
    price:typeof data.price==="number"?data.price:null,sourceChannel:normalizeSource(data.source_channel),deletedAt:undefined};
}
