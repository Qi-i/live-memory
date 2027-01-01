import test from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";

const owner="10000000-0000-4000-8000-000000000001",other="10000000-0000-4000-8000-000000000002",
 id="20000000-0000-4000-8000-000000000001",bad="20000000-0000-4000-8000-000000000002";
const hash=b=>createHash("sha256").update(b).digest("hex");
const migration=await readFile(new URL("../supabase/migrations/030_concert_repair_queue.sql",import.meta.url),"utf8");
const timeMigration=await readFile(new URL("../supabase/migrations/031_concert_repair_time.sql",import.meta.url),"utf8");
const guardSource=await readFile(new URL("../supabase/migrations/025_v3_authenticated_full_media_archive.sql",import.meta.url),"utf8");
const canonicalCas=await readFile(new URL("../supabase/migrations/027_v3_legacy_cdn_media_reference_compat.sql",import.meta.url),"utf8");
test("one-shot repair queue: exact staging, strict owner grants, leases, partial readback, no source writes",async()=>{
 const db=new PGlite();
 try{
 // Isolated synthetic database only; no real auth or production records.
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create schema auth; create schema live_memory_private; create schema storage;
 create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('fixture.uid',true),'')::uuid $$;
 grant usage on schema auth to authenticated;
 grant execute on function auth.uid() to authenticated;
 create table public.live_memory_v3_secure_records(user_id uuid,id text,payload jsonb,v3_revision bigint,deleted_at timestamptz,primary key(user_id,id));
 insert into auth.users values ('${owner}'),('${other}');`);
 const expected={title:"Tour - Place",date:"2026-12-30",city:"Place",venue:"Venue"};
 const row1={id:"r1",...expected,media:[],price:123,remark:"unchanged"},row2={id:"r2",...expected,media:[],price:456};
 const original=Buffer.from("synthetic fixture bytes for immutable image hash verification");const h=hash(original);
 const patches=[{recordId:"r1",expected,title:"Tour",assets:[]},{recordId:"r2",expected,assets:[{kind:"seatMap",dataUrl:"data:image/png;base64,"+original.toString("base64"),mime:"image/png",sha256:h,sourceUrl:"https://example.test/img",sourcePage:"https://example.test/show",replaceExisting:false}]}];
 const data=Buffer.from(JSON.stringify({schema:"live-memory-media-repair-v1",patches}),"utf8");
 await db.query("insert into public.live_memory_v3_secure_records values ($1,'r1',$2,4,null),($1,'r2',$3,7,null)",[owner,row1,row2]);
 await db.exec(migration);
 await db.exec(timeMigration);
 async function stage(task,sha){await db.query("insert into live_memory_private.concert_repair_tasks(id,owner_id,sha256,byte_count,chunk_count,approval_ref,expires_at) values($1,$2,$3,$4,1,'synthetic-confirmation',now()+interval '12 hours')",[task,owner,sha,data.length]);await db.query("insert into live_memory_private.concert_repair_chunks values($1,0,$2)",[task,new Uint8Array(data)]);}
 await stage(bad,"f".repeat(64));await assert.rejects(db.query("select live_memory_private.seal_concert_repair($1)",[bad]),/REPAIR_PAYLOAD_HASH/);
 await db.query("delete from live_memory_private.concert_repair_tasks where id=$1",[bad]);
 await stage(id,hash(data));
 const sealed=(await db.query("select live_memory_private.seal_concert_repair($1) as x",[id])).rows[0].x;
 assert.equal(sealed.records,2);assert.equal(sealed.state,"ready");
 const q=async(action,expectedUser=owner,task=null,lease=null,part=null)=>(await db.query("select public.live_memory_concert_repair_queue_v1($1,$2,$3,$4,$5) as x",[action,expectedUser,task,lease,part])).rows[0].x;
 const as=async who=>{await db.exec("reset role; set role authenticated;");await db.query("select set_config('fixture.uid',$1,false)",[who])};
 await as(other);await assert.rejects(q("claim",owner),/REPAIR_AUTH_REQUIRED/);assert.equal(await q("claim",other),null);
 await assert.rejects(db.query("select * from live_memory_private.concert_repair_tasks"),/permission denied/);
 await assert.rejects(db.query("select live_memory_private.seal_concert_repair($1)",[id]),/permission denied/);
 await as(owner);const d=await q("claim");assert.equal(d.id,id);assert.deepEqual(d.revisions,{r1:"4",r2:"7"});assert.equal(await q("claim"),null);
 const chunk=await q("chunk",owner,id,d.lease,0);assert.ok(Buffer.from(chunk.body,"base64").equals(data));
 await as(other);await assert.rejects(q("chunk",other,id,d.lease,0),/REPAIR_LEASE_CHANGED/);
 await db.exec("reset role");await db.query("update live_memory_private.concert_repair_tasks set lease_until=now()-interval '1 second' where id=$1",[id]);
 await as(owner);const second=await q("claim");assert.notEqual(second.lease,d.lease);await assert.rejects(q("chunk",owner,id,d.lease,0),/REPAIR_LEASE_CHANGED/);
 await db.exec("reset role");
 // Emulate one committed CAS and one real intervening edit in the synthetic source table.
 await db.query("update public.live_memory_v3_secure_records set payload=$1,v3_revision=5 where user_id=$2 and id='r1'",[{...row1,title:"Tour"},owner]);
 await db.query("update public.live_memory_v3_secure_records set v3_revision=8 where user_id=$1 and id='r2'",[owner]);
 await as(owner);const completed=await q("finish",owner,id,second.lease);
 assert.deepEqual(completed,{state:"attention",done:1,conflicts:1,pending:0});assert.equal(await q("claim"),null);
 await assert.rejects(q("finish",owner,id,second.lease),/REPAIR_LEASE_CHANGED/);
 await db.exec("reset role");const rows=(await db.query("select id,payload,v3_revision from public.live_memory_v3_secure_records order by id")).rows;
 assert.equal(rows.length,2);assert.equal(rows[0].payload.price,123);assert.equal(rows[0].payload.remark,"unchanged");assert.deepEqual(rows[1].payload,row2);
 const status=(await db.query("select state,done_count,conflict_count,pending_count from live_memory_private.concert_repair_tasks where id=$1",[id])).rows[0];assert.deepEqual(status,{state:"attention",done_count:1,conflict_count:1,pending_count:0});
 assert.equal((await db.query("select count(*)::int n from live_memory_private.concert_repair_chunks where task_id=$1",[id])).rows[0].n,0);
 // Stage another bounded attempt to verify server readback, retry and final purge.
 const retry="20000000-0000-4000-8000-000000000003";await stage(retry,hash(data));await db.query("select live_memory_private.seal_concert_repair($1)",[retry]);
 await as(owner);const retryLease=await q("claim");const pending=await q("finish",owner,retry,retryLease.lease);
 assert.deepEqual(pending,{state:"ready",done:1,conflicts:0,pending:1});assert.equal(await q("claim"),null);
 await db.exec("reset role");await db.query("update live_memory_private.concert_repair_tasks set retry_after=now()-interval '1 second' where id=$1",[retry]);
 await as(owner);const finalLease=await q("claim");
 await db.exec("reset role");await db.query("insert into storage.objects values (\'echo-v3-media-staging\',$1)",[owner+"/v3/synthetic/"+h+".png"]);await db.query("update public.live_memory_v3_secure_records set payload=$1,v3_revision=9 where user_id=$2 and id='r2'",[{...row2,media:[{kind:"seatMap",recordId:"r2",storagePath:owner+"/v3/synthetic/"+h+".png"}]},owner]);
 await as(owner);const done=await q("finish",owner,retry,finalLease.lease);assert.deepEqual(done,{state:"complete",done:2,conflicts:0,pending:0});assert.equal(await q("claim"),null);
 await db.exec("reset role");assert.equal((await db.query("select count(*)::int n from live_memory_private.concert_repair_chunks where task_id=$1",[retry])).rows[0].n,0);
 const expired="20000000-0000-4000-8000-000000000004";await stage(expired,hash(data));
 await db.query("update live_memory_private.concert_repair_tasks set created_at=now()-interval '2 hours',expires_at=now()-interval '1 second' where id=$1",[expired]);
 await as(owner);assert.equal(await q("claim"),null);await db.exec("reset role");
 assert.equal((await db.query("select state from live_memory_private.concert_repair_tasks where id=$1",[expired])).rows[0].state,"expired");
 assert.equal((await db.query("select count(*)::int n from live_memory_private.concert_repair_chunks where task_id=$1",[expired])).rows[0].n,0);
 const neverOpen="20000000-0000-4000-8000-000000000005";await stage(neverOpen,hash(data));
 await db.query("update live_memory_private.concert_repair_tasks set created_at=now()-interval '2 hours',expires_at=now()-interval '1 second' where id=$1",[neverOpen]);
 await as(owner);await assert.rejects(db.query("select live_memory_private.purge_expired_concert_repairs()"),/permission denied/);
 await db.exec("reset role");assert.equal((await db.query("select live_memory_private.purge_expired_concert_repairs() n")).rows[0].n,1);
 assert.equal((await db.query("select state from live_memory_private.concert_repair_tasks where id=$1",[neverOpen])).rows[0].state,"expired");

 // Time-only extension: exact old time, scoped lease, and authoritative readback.
 const timeId="20000000-0000-4000-8000-000000000006";
 const activeRow={...row1,title:"Tour",time:"19:00",status:"planned"};
 await db.query("update public.live_memory_v3_secure_records set payload=$1,v3_revision=12 where user_id=$2 and id='r1'",[activeRow,owner]);
 const timePatch={recordId:"r1",expected:{...expected,title:"Tour",time:"19:00"},time:"19:15",timeSource:"https://example.test/organizer",assets:[]};
 async function stageTime(task,patches){
   const bytes=Buffer.from(JSON.stringify({schema:"live-memory-media-repair-v1",patches}),"utf8");
   await db.query("insert into live_memory_private.concert_repair_tasks(id,owner_id,sha256,byte_count,chunk_count,approval_ref,expires_at) values($1,$2,$3,$4,1,'synthetic-time-authorization',now()+interval '12 hours')",[task,owner,hash(bytes),bytes.length]);
   await db.query("insert into live_memory_private.concert_repair_chunks values($1,0,$2)",[task,new Uint8Array(bytes)]);
 }
 for(const [patches,error] of [
  [[{...timePatch,time:"24:00"}],/REPAIR_PATCH_SCHEMA/],
  [[{...timePatch,expected:{...timePatch.expected,time:"18:00"}}],/REPAIR_OWNER_RECORD_CHANGED/],
  [[{...timePatch,date:"2027-01-02",dateSource:"https://example.test/organizer"}],/REPAIR_PATCH_SCHEMA/],
  [[timePatch,{...timePatch,recordId:"r2"}],/REPAIR_PATCH_SCHEMA/],
 ]){
  await stageTime(timeId,patches);
  await assert.rejects(db.query("select live_memory_private.seal_concert_repair($1)",[timeId]),error);
  await db.query("delete from live_memory_private.concert_repair_tasks where id=$1",[timeId]);
 }
 await stageTime(timeId,[timePatch]);
 await db.query("select live_memory_private.seal_concert_repair($1)",[timeId]);
 const armed=(await db.query("select payload,v3_revision from public.live_memory_v3_secure_records where id='r1'")).rows[0];
 assert.deepEqual(armed,{payload:activeRow,v3_revision:12});
 await db.exec("alter table public.live_memory_v3_secure_records add column updated_at timestamptz not null default now(); grant usage on schema storage to authenticated; grant select on storage.objects to authenticated;");
 await db.exec(guardSource.slice(guardSource.indexOf("alter table public.live_memory_v3_secure_records enable row level security"),guardSource.indexOf("create or replace function public.live_memory_v3_cas_secure_account(")));
 await db.exec(canonicalCas);
 const cas=async(expectedUser,revision,id="r1")=>(await db.query("select id,payload,v3_revision from public.live_memory_v3_cas_secure_account($1,$2,$3,$4)",[id,{...activeRow,time:"19:15"},revision,expectedUser])).rows;
 await assert.rejects(db.query("update public.live_memory_v3_secure_records set payload=$1 where id='r1'",[{...activeRow,time:"19:15"}]),/V3_SECURE_DIRECT_WRITE_FENCED/);
 await as(other);assert.equal(await q("claim",other),null);await assert.rejects(cas(owner,12),/V3_SECURE_ACCOUNT_CHANGED/);
 await as(owner);const timeLease=await q("claim");assert.equal(timeLease.id,timeId);assert.deepEqual(timeLease.revisions,{r1:"12"});
 const stillPending=await q("finish",owner,timeId,timeLease.lease);assert.deepEqual(stillPending,{state:"ready",done:0,conflicts:0,pending:1});
 await db.exec("reset role");
 await db.query("update live_memory_private.concert_repair_tasks set retry_after=now()-interval '1 second' where id=$1",[timeId]);
 await as(owner);const confirmLease=await q("claim");assert.equal(confirmLease.id,timeId);
 await assert.rejects(cas(owner,11),/V3_SECURE_REVISION_CONFLICT/);
 await assert.rejects(cas(owner,12,"r2"),/V3_SECURE_INVALID_PAYLOAD/);
 const casResult=await cas(owner,12);assert.deepEqual(casResult,[{id:"r1",payload:{...activeRow,time:"19:15"},v3_revision:13}]);
 assert.deepEqual(await q("finish",owner,timeId,confirmLease.lease),{state:"complete",done:1,conflicts:0,pending:0});
 await db.exec("reset role");
 assert.deepEqual((await db.query("select payload,v3_revision from public.live_memory_v3_secure_records where id='r1'")).rows[0],{payload:{...activeRow,time:"19:15"},v3_revision:13});
 // A genuine owner session may consume one sealed time task on a native sync.
 const nativeSql=await readFile(new URL("../supabase/migrations/032_owner_sealed_time_consumer.sql",import.meta.url),"utf8");
 await db.exec("create function public.live_memory_v3_mode_account() returns text language sql stable as $$ select 'v3'::text $$;");
 await db.exec(nativeSql);
 const consume=async(expectedUser=owner)=>(await db.query("select public.live_memory_apply_sealed_time_repair_v1($1) as x",[expectedUser])).rows[0].x;
 const noop={state:"noop",done:0,conflicts:0,pending:0},complete={state:"complete",done:1,conflicts:0,pending:0},attention={state:"attention",done:0,conflicts:1,pending:0};
 const nativeId="20000000-0000-4000-8000-000000000007";
 const nativePatch={...timePatch,expected:{...timePatch.expected,time:"19:15"},time:"19:30"};
 await stageTime(nativeId,[nativePatch]);
 await db.query("select live_memory_private.seal_concert_repair($1)",[nativeId]);
 await db.exec("set role anon");
 await assert.rejects(consume(),/permission denied/);
 await as(other);await assert.rejects(consume(owner),/REPAIR_AUTH_REQUIRED/);
 assert.deepEqual(await consume(other),noop);
 await as(owner);const nativeResults=await Promise.all([consume(),consume()]);
 assert.equal(nativeResults.filter(x=>x.state==="complete").length,1);
 assert.equal(nativeResults.filter(x=>x.state==="noop").length,1);
 assert.deepEqual(await consume(),noop);
 await db.exec("reset role");
 const nativeRow=(await db.query("select payload,v3_revision from public.live_memory_v3_secure_records where id='r1'")).rows[0];
 assert.equal(nativeRow.v3_revision,14);
 const {updatedAt,...unchanged}=nativeRow.payload;
 assert.match(updatedAt,/Z$/);assert.deepEqual(unchanged,{...activeRow,time:"19:30"});
 assert.equal((await db.query("select count(*)::int n from live_memory_private.concert_repair_chunks where task_id=$1",[nativeId])).rows[0].n,0);
 // Ordinary media/title work is not consumed, even with a valid owner.
 const ordinaryId="20000000-0000-4000-8000-000000000008";
 await stageTime(ordinaryId,[{recordId:"r1",expected:{...expected,title:"Tour"},title:"Tour2",assets:[]}]);
 await db.query("select live_memory_private.seal_concert_repair($1)",[ordinaryId]);
 await as(owner);assert.deepEqual(await consume(),noop);
 await db.exec("reset role");assert.equal((await db.query("select state from live_memory_private.concert_repair_tasks where id=$1",[ordinaryId])).rows[0].state,"ready");
 await db.query("delete from live_memory_private.concert_repair_tasks where id=$1",[ordinaryId]);
 // The canonical CAS can race after staging; the sealed revision must win or report attention.
 const raceId="20000000-0000-4000-8000-000000000009";
 const racePatch={...nativePatch,expected:{...nativePatch.expected,time:"19:30"},time:"19:45"};
 await stageTime(raceId,[racePatch]);await db.query("select live_memory_private.seal_concert_repair($1)",[raceId]);
 await as(owner);
 await db.query("select * from public.live_memory_v3_cas_secure_account($1,$2,$3,$4)",["r1",{...nativeRow.payload,price:789},14,owner]);
 assert.deepEqual(await consume(),attention);
 await db.exec("reset role");
 assert.deepEqual((await db.query("select payload,v3_revision from public.live_memory_v3_secure_records where id='r1'")).rows[0],{payload:{...nativeRow.payload,price:789},v3_revision:15});
 // A still-live Web lease is never stolen, and an expired task never runs.
 const leaseId="20000000-0000-4000-8000-000000000010";
 await stageTime(leaseId,[racePatch]);await db.query("select live_memory_private.seal_concert_repair($1)",[leaseId]);
 await as(owner);const lease=await q("claim");assert.equal(lease.id,leaseId);assert.deepEqual(await consume(),noop);
 await db.exec("reset role");
 await db.query("update live_memory_private.concert_repair_tasks set created_at=now()-interval '2 hours',expires_at=now()-interval '1 second' where id=$1",[leaseId]);
 await as(owner);assert.deepEqual(await consume(),noop);
 await db.exec("reset role");
 assert.equal((await db.query("select v3_revision from public.live_memory_v3_secure_records where id='r1'")).rows[0].v3_revision,15);
 // Unexpected failure after the canonical CAS must roll back the entire operation,
 // including the record write, task status, attempts, and private chunk cleanup.
 await db.query("select live_memory_private.purge_expired_concert_repairs()");
 const failingId="20000000-0000-4000-8000-000000000011";
 await stageTime(failingId,[racePatch]);await db.query("select live_memory_private.seal_concert_repair($1)",[failingId]);
 await db.exec(`create function live_memory_private.fixture_fail_complete() returns trigger language plpgsql as $$ begin
   if new.id='${failingId}' and new.state='complete' then raise exception 'FIXTURE_FAILURE_AFTER_CAS'; end if;
   return new; end $$;
   create trigger fixture_fail_complete before update on live_memory_private.concert_repair_tasks
   for each row execute function live_memory_private.fixture_fail_complete();`);
 await as(owner);await assert.rejects(consume(),/FIXTURE_FAILURE_AFTER_CAS/);
 await db.exec("reset role");
 const afterFailure=(await db.query("select payload,v3_revision from public.live_memory_v3_secure_records where id='r1'")).rows[0];
 assert.equal(afterFailure.v3_revision,15);assert.equal(afterFailure.payload.time,"19:30");
 assert.deepEqual((await db.query("select state,attempts from live_memory_private.concert_repair_tasks where id=$1",[failingId])).rows[0],{state:"ready",attempts:0});
 assert.equal((await db.query("select count(*)::int n from live_memory_private.concert_repair_chunks where task_id=$1",[failingId])).rows[0].n,1);
 await db.exec("drop trigger fixture_fail_complete on live_memory_private.concert_repair_tasks");
 await as(owner);assert.deepEqual(await consume(),complete);
 await db.exec("reset role");
 const afterSuccess=(await db.query("select payload,v3_revision from public.live_memory_v3_secure_records where id='r1'")).rows[0];
 const {updatedAt:afterSuccessUpdated,...afterSuccessStable}=afterSuccess.payload;
 const {updatedAt:afterFailureUpdated,...afterFailureStable}=afterFailure.payload;
 assert.equal(afterSuccess.v3_revision,16);assert.deepEqual(afterSuccessStable,{...afterFailureStable,time:"19:45"});
 }finally{await db.close();}
});
