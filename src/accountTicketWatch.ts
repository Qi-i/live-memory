import { safeWatchPoster, validateWatch, type WatchDraft, type WatchItem } from "./ticketWatch";
import type { EventRecord } from "./domain";

export type WatchPayload = Omit<WatchDraft, "assistance" | "posterUrl">;
export type WatchRow = { id: string; revision: string; payload: WatchPayload | null };
type Mutation = WatchRow & { expected: string | null; conflict?: boolean; purchase?:EventRecord };
type State = { rows: WatchRow[]; queue: Mutation[]; verified: boolean; notes: Record<string,string>; posters: Record<string,{source: string; url: string}> };
type Failure = { code?: string; message?: string };
type Rpc = (name: string, args: Record<string,unknown>) => PromiseLike<{ data:unknown; error:Failure | null }>;

export const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export const ticketWatchAccountEnabled = import.meta.env?.VITE_TICKET_WATCH_ACCOUNT_V1 === "1";
const LIST = "live_memory_ticket_watch_list_v1";
const CAS = "live_memory_ticket_watch_cas_v1";
const PAGE = 200;
const MAX_PAGES = 20;

const json = (value:unknown):string => {
  if (Array.isArray(value)) return "["+value.map(json).join(",")+"]";
  if (value && typeof value==="object") {
    const row = value as Record<string,unknown>;
    return "{"+Object.keys(row).sort().map(k=>JSON.stringify(k)+":"+json(row[k])).join(",")+"}";
  }
  return JSON.stringify(value);
};

export function watchPayload(value: WatchDraft): WatchPayload {
  const { assistance: _private, posterUrl: _browserPoster, ...fields } = validateWatch(value);
  return fields;
}

function parseRow(input: unknown): WatchRow {
  const row = input as Partial<WatchRow> | null;
  if (!row || typeof row.id !== "string" || !UUID.test(row.id) || typeof row.revision !== "string" || !UUID.test(row.revision)) {
    throw Error("待抢清单返回了无效记录。");
  }
  if (row.payload === null) return {id:row.id, revision:row.revision, payload:null};
  const p = row.payload;
  if (!p || typeof p !== "object" || Array.isArray(p) || "assistance" in p) throw Error("待抢清单返回了无效数据。");
  const normalized = watchPayload({...p, assistance:""});
  if (Object.keys(p).some(k=>!Object.prototype.hasOwnProperty.call({...normalized,sessions:1,tiers:1,venue:1},k))) throw Error("待抢清单包含不支持的字段。");
  return {id:row.id,revision:row.revision,payload:normalized};
}

function parseList(input:unknown): WatchRow[] {
  if (!Array.isArray(input)) throw Error("待抢云端响应不完整。");
  return input.map(parseRow);
}

function raise(error: Failure): never {
  if(error.message?.includes("TICKET_WATCH_ARCHIVE_V3_REQUIRED")) throw Error("当前账号未取得 V3 档案写入权限。购票改动仍留在此浏览器。");
  if (error.code === "PGRST202" || error.code === "42883") throw Error("账号待抢同步尚未启用；本机记录仍保留。");
  if (error.code === "42501") throw Error("待抢账号已切换或登录失效。");
  throw Error("待抢云端暂未确认。可以重试，未确认的改动仍保存在此浏览器。");
}

const merge = (rows:WatchRow[], row:WatchRow) => rows.filter(r=>r.id!==row.id).concat(row);

/** Account-scoped durable outbox. One unresolved edit per item; no
 * automatic rebasing. Retry preserves the original revision and payload. */
export class AccountTicketWatch {
  readonly key: string;
  constructor(
    readonly owner:string, private storage:Storage, private rpc:Rpc,
    private assertOwner:()=>void,
    private lock:<T>(callback:()=>Promise<T>)=>Promise<T>,
    private newRevision:()=>string = () => crypto.randomUUID(),
  ) {
    if (!UUID.test(owner)) throw Error("请先登录现场记账号。");
    this.key = "live-memory-account-watch-v1:"+owner;
  }

  state(): State {
    this.assertOwner();
    const raw = this.storage.getItem(this.key);
    if (!raw) return {rows:[],queue:[],verified:false,notes:{},posters:{}};
    const parsed = JSON.parse(raw) as State;
    return {
      verified:parsed.verified === true,
      rows:parseList(parsed.rows),
      notes:parsed.notes || {},
      posters:parsed.posters || {},
      queue:parsed.queue.map(input=>({
        ...parseRow(input),
        expected:input.expected === null ? null : UUID.test(input.expected) ? input.expected : (()=>{throw Error("本机待发版本无效。");})(),
        conflict:input.conflict === true,
        ...(input.purchase ? {purchase:input.purchase} : {}),
      })),
    };
  }

  private write(state:State) {
    this.assertOwner();
    this.storage.setItem(this.key, JSON.stringify(state));
  }

  items(): WatchItem[] {
    const {rows,queue,notes,posters} = this.state();
    const overlay = queue.filter(op=>!op.conflict).reduce<WatchRow[]>((list,op)=>merge(list,op),rows);
    return overlay.flatMap(r=>{
      if (!r.payload) return [];
      const art=posters[r.id];
      const posterUrl=art?.source===r.payload.sourceUrl ? safeWatchPoster(art?.url) : "";
      return [{...r.payload,id:r.id,revision:r.revision,assistance:notes[r.id]||"",...(posterUrl?{posterUrl}:{})}];
    })
      .sort((a,b)=>(a.saleTime||"9999").localeCompare(b.saleTime||"9999")||a.name.localeCompare(b.name,"zh"));
  }

  // A complete list is required before replacing the verified snapshot.
  async refresh() {
    await this.lock(async()=>{
      this.assertOwner();
      let after:string|null=null;
      const rows:WatchRow[]=[];
      for(let page=0;page<MAX_PAGES;page++) {
        this.assertOwner();
        const {data,error}=await this.rpc(LIST,{p_expected_user:this.owner,p_after:after,p_limit:PAGE});
        this.assertOwner();
        if(error) raise(error);
        const batch=parseList(data);
        if(batch.length>PAGE) throw Error("云端待抢分页无效。");
        for(const row of batch) {
          if(after!==null && row.id<=after) throw Error("云端待抢分页游标未推进。");
          rows.push(row);after=row.id;
        }
        if(batch.length<PAGE) {
          this.write({...this.state(),rows,verified:true});
          return;
        }
      }
      throw Error("待抢清单过大，未覆盖现有本机快照。");
    });
  }

  async save(id:string, expected:string|null, next:WatchItem|null) {
    return this.lock(async()=>{
      const state=this.state();
      if(!state.verified) throw Error("请先读取账号清单；本机旧清单不会上传。");
      if(!UUID.test(id) || (next && next.id!==id) || state.queue.some(x=>x.id===id))
        throw Error("该条记录有一项待处理改动，请先重试或处理冲突。");
      const remote=state.rows.find(x=>x.id===id);
      if((remote?.revision||null)!==expected || (remote && !remote.payload))
        throw Error("该条记录已在别处变更，请刷新后编辑。");
      const payload=next ? watchPayload(next) : null;
      if(next?.assistance?.trim()) state.notes[id]=next.assistance.trim().slice(0,1000);
      else delete state.notes[id];
      // A change only to the device note must not create a cloud mutation.
      if (next && (next.archivedId || (remote?.payload?.archivedId || remote?.payload?.closed))) {
        throw Error("已结束的待抢记录不支持再次编辑。");
      }
      const url=safeWatchPoster(next?.posterUrl);
      if(url && payload?.sourceUrl) state.posters[id]={source:payload.sourceUrl,url};
      else delete state.posters[id];
      if(remote && json(remote.payload) === json(payload)) {this.write(state);return;}
      state.queue.push({id,expected,revision:next?.revision || this.newRevision(),payload});
      this.write(state);
    });
  }

  async purchase(item:WatchItem, record:EventRecord) {
    return this.lock(async()=>{
      const state=this.state();
      const remote=state.rows.find(r=>r.id===item.id);
      if(!state.verified || !remote?.payload || remote.revision!==item.revision || remote.payload.archivedId || remote.payload.closed)
        throw Error("待抢记录已变化，请刷新清单后再试。");
      if(state.queue.some(op=>op.id===item.id)) throw Error("该条记录已有待确认改动，请返回清单处理。");
      if(record.id!=="record-"+item.id || record.media.length || record.deletedAt || record.mediaTombstones?.length) {
        throw Error("请先保存购票信息；照片在演出档案里添加。");
      }
      state.queue.push({id:item.id,expected:item.revision,revision:this.newRevision(),
        payload:{...remote.payload,archivedId:record.id},purchase:record});
      this.write(state);
    });
  }

  async retry() {
    return this.lock(async()=>{
      let state=this.state();
      for(const op of state.queue) {
        if(op.conflict) continue;
        const args={p_expected_user:this.owner,p_id:op.id,p_expected_revision:op.expected,p_revision:op.revision};
        const {data,error}=op.purchase
          ? await this.rpc("live_memory_ticket_watch_purchase_v1",{...args,p_record:op.purchase})
          : await this.rpc(CAS,{...args,p_payload:op.payload});
        this.assertOwner();
        this.assertOwner();
        if(error?.code==="P0001" && error.message?.includes("TICKET_WATCH_REVISION_CONFLICT")) {
          state={...state,queue:state.queue.map(x=>x.id===op.id?{...x,conflict:true}:x)};
          this.write(state);
          continue;
        }
        if(error) raise(error);
        const rows=parseList(data);
        if(rows.length!==1 || rows[0].id!==op.id || rows[0].revision!==op.revision || json(rows[0].payload)!==json(op.payload)) {
          throw Error("云端回执不匹配，保留本机改动待重试。");
        }
        state={...state,rows:merge(state.rows,rows[0]),queue:state.queue.filter(x=>x.id!==op.id)};
        this.write(state);
      }
    });
  }

  async abandonConflict(id:string) {
    return this.lock(async()=>{
      const state=this.state();
      const queue=state.queue.filter(x=>x.id!==id || !x.conflict);
      this.write({...state,queue});
    });
  }
}
