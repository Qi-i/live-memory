-- Add only one explicit time correction to the existing finite repair envelope.
-- The authenticated secure-account CAS remains the sole archive writer.
create or replace function live_memory_private.seal_concert_repair(p_task uuid)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare t live_memory_private.concert_repair_tasks%rowtype; raw bytea; d jsonb; p jsonb; a jsonb; b bytea;
 n integer; total bigint; meta jsonb:='[]'; revs jsonb:='{}'; r record; pid text;
begin
 select * into t from live_memory_private.concert_repair_tasks where id=p_task for update;
 if not found or t.state<>'draft' or t.expires_at<=now() then raise exception 'REPAIR_NOT_DRAFT'; end if;
 select count(*),coalesce(sum(octet_length(body)),0),string_agg(body,''::bytea order by part)
 into n,total,raw from live_memory_private.concert_repair_chunks where task_id=p_task;
 if n<>t.chunk_count or t.chunk_count<>ceil(t.byte_count/262144.0)::integer or total<>t.byte_count or exists(select 1 from live_memory_private.concert_repair_chunks where task_id=p_task and (part>=t.chunk_count or octet_length(body)<>least(262144,t.byte_count-part*262144)))
 or encode(sha256(raw),'hex') is distinct from t.sha256 then raise exception 'REPAIR_PAYLOAD_HASH'; end if;
 d:=convert_from(raw,'UTF8')::jsonb;
 if jsonb_typeof(d)<>'object' or d-'schema'-'patches'<>'{}'::jsonb or d->>'schema' is distinct from 'live-memory-media-repair-v1'
 or jsonb_typeof(d->'patches') is distinct from 'array' or jsonb_array_length(d->'patches') not between 1 and 80 then raise exception 'REPAIR_SCHEMA'; end if;
 total:=0;
 for p in select value from jsonb_array_elements(d->'patches') loop
   pid:=p->>'recordId';
   if jsonb_typeof(p)<>'object' or p-ARRAY['recordId','expected','title','date','dateSource','time','timeSource','assets']<>'{}'::jsonb
   or coalesce(length(pid),0) not between 1 and 512 or revs ? pid or jsonb_typeof(p->'expected') is distinct from 'object'
   or (p->'expected')-ARRAY['title','date','city','venue','time']<>'{}'::jsonb
   or exists(select 1 from unnest(ARRAY['title','date','city','venue']) k where jsonb_typeof(p->'expected'->k) is distinct from 'string' or length(p->'expected'->>k)>4096)
   or (p->'expected'->>'date') !~ '^\d{4}-\d{2}-\d{2}$'
   or (p ? 'title' and (jsonb_typeof(p->'title')<>'string' or length(p->>'title') not between 1 and 4096 or p->>'title'=p->'expected'->>'title'))
   or (p ? 'date' and (jsonb_typeof(p->'date')<>'string' or p->>'date' !~ '^\d{4}-\d{2}-\d{2}$' or p->>'date'=p->'expected'->>'date' or coalesce(p->>'dateSource','') !~ '^https://[^[:space:]"<>]+$' or length(p->>'dateSource')>4096))
   or (p ? 'dateSource' and not p ? 'date')
   or jsonb_typeof(p->'assets') is distinct from 'array' or jsonb_array_length(p->'assets')>2
   or (p ? 'time' and (jsonb_typeof(p->'time') is distinct from 'string'
      or jsonb_typeof(p->'expected'->'time') is distinct from 'string'
      or coalesce(p->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(p->'expected'->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or p->>'time'=p->'expected'->>'time'
      or jsonb_typeof(p->'timeSource') is distinct from 'string'
      or coalesce(p->>'timeSource','') !~ '^https://[^[:space:]"<>]+$'
      or length(p->>'timeSource')>4096 or jsonb_array_length(d->'patches')<>1
      or p ? 'title' or p ? 'date' or jsonb_array_length(p->'assets')<>0))
   or (not p ? 'time' and (p ? 'timeSource' or (p->'expected') ? 'time'))
   or (not p ? 'title' and not p ? 'date' and not p ? 'time' and jsonb_array_length(p->'assets')=0) then raise exception 'REPAIR_PATCH_SCHEMA'; end if;
   select v3_revision,payload,deleted_at into r from public.live_memory_v3_secure_records where user_id=t.owner_id and id=pid for share;
   if not found or r.deleted_at is not null or r.payload->>'city' is distinct from p->'expected'->>'city' or r.payload->>'venue' is distinct from p->'expected'->>'venue'
   or (r.payload->>'date' is distinct from p->'expected'->>'date' and r.payload->>'date' is distinct from p->>'date')
   or (p ? 'time' and r.payload->>'time' is distinct from p->'expected'->>'time')
   or (r.payload->>'title' is distinct from p->'expected'->>'title' and r.payload->>'title' is distinct from p->>'title') then raise exception 'REPAIR_OWNER_RECORD_CHANGED'; end if;
   revs:=revs||jsonb_build_object(pid,r.v3_revision::text);
   if (select count(distinct value->>'kind') from jsonb_array_elements(p->'assets'))<>jsonb_array_length(p->'assets') then raise exception 'REPAIR_DUPLICATE_ASSET'; end if;
   for a in select value from jsonb_array_elements(p->'assets') loop
     if jsonb_typeof(a)<>'object' or a-ARRAY['kind','dataUrl','mime','sha256','sourceUrl','sourcePage','replaceExisting']<>'{}'::jsonb
     or coalesce(a->>'kind','') not in ('poster','seatMap') or coalesce(a->>'mime','') not in ('image/png','image/jpeg','image/webp')
     or coalesce(a->>'sha256','') !~ '^[a-f0-9]{64}$'
     or coalesce(a->>'sourceUrl','') !~ '^https://[^[:space:]"<>]+$' or coalesce(a->>'sourcePage','') !~ '^https://[^[:space:]"<>]+$'
     or length(a->>'sourceUrl')>4096 or length(a->>'sourcePage')>4096
     or jsonb_typeof(a->'dataUrl') is distinct from 'string' or length(a->>'dataUrl')>8388608
     or left(a->>'dataUrl',length('data:'||(a->>'mime')||';base64,')) is distinct from ('data:'||(a->>'mime')||';base64,')
     or (a ? 'replaceExisting' and jsonb_typeof(a->'replaceExisting')<>'boolean')
     or (a->>'kind'<>'poster' and a->>'replaceExisting'='true') then raise exception 'REPAIR_ASSET_SCHEMA'; end if;
     b:=decode(split_part(a->>'dataUrl',',',2),'base64');total:=total+octet_length(b);
     if octet_length(b)<16 or total>33554432 or encode(sha256(b),'hex') is distinct from a->>'sha256' then raise exception 'REPAIR_ASSET_HASH'; end if;
   end loop;
   meta:=meta||jsonb_build_array(jsonb_set(p,'{assets}',coalesce((select jsonb_agg(value-'dataUrl') from jsonb_array_elements(p->'assets')),'[]'::jsonb)));
 end loop;
 update live_memory_private.concert_repair_tasks set revisions=revs,metadata=meta,state='ready',sealed_at=now(),pending_count=jsonb_array_length(meta) where id=p_task;
 return jsonb_build_object('id',p_task,'sha256',t.sha256,'records',jsonb_array_length(meta),'bytes',t.byte_count,'state','ready');
end $$;
revoke all on function live_memory_private.seal_concert_repair(uuid) from public,anon,authenticated,service_role;

-- Private definer, exposed only through an invoker wrapper. The owner comes
-- exclusively from the genuine application JWT, never a requested owner ID.
create or replace function live_memory_private.concert_repair_request(p_action text,p_expected_user uuid,p_id uuid,p_lease uuid,p_part integer)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare u uuid:=(select auth.uid()); t live_memory_private.concert_repair_tasks%rowtype; p jsonb; a jsonb; r record; payload jsonb; ok boolean;
 done integer:=0; conflicts integer:=0; pending integer:=0; next_state text; chunk bytea;
begin
 if u is null or u is distinct from p_expected_user then raise exception 'REPAIR_AUTH_REQUIRED' using errcode='42501'; end if;
 if p_action='claim' then
   update live_memory_private.concert_repair_tasks set state='expired',lease_id=null,lease_until=null,finished_at=now()
     where owner_id=u and expires_at<=now() and state in ('draft','ready','leased');
   update live_memory_private.concert_repair_tasks set state='attention',lease_id=null,lease_until=null,finished_at=now()
     where owner_id=u and attempts>=3 and state='leased' and lease_until<=now();
   delete from live_memory_private.concert_repair_chunks c using live_memory_private.concert_repair_tasks q
     where c.task_id=q.id and q.owner_id=u and q.state in ('attention','expired','complete');
   select * into t from live_memory_private.concert_repair_tasks where owner_id=u and expires_at>now()
      and attempts<3 and (state='ready' and (retry_after is null or retry_after<=now()) or state='leased' and lease_until<=now())
      order by created_at,id limit 1 for update skip locked;
   if not found then return null; end if;
   update live_memory_private.concert_repair_tasks set state='leased',lease_id=gen_random_uuid(),
     lease_until=least(now()+interval '15 minutes',expires_at),attempts=attempts+1 where id=t.id returning * into t;
   return jsonb_build_object('id',t.id,'lease',t.lease_id,'sha256',t.sha256,'bytes',t.byte_count,'chunks',t.chunk_count,
     'revisions',t.revisions,'leaseMs',floor(extract(epoch from(t.lease_until-now()))*1000)::bigint);
 end if;
 select * into t from live_memory_private.concert_repair_tasks where id=p_id and owner_id=u for update;
 if not found or t.state<>'leased' or t.lease_id is distinct from p_lease or t.lease_until<=now() or t.expires_at<=now()
 then raise exception 'REPAIR_LEASE_CHANGED' using errcode='42501'; end if;
 if p_action='chunk' then
   if p_part is null or p_part<0 or p_part>=t.chunk_count then raise exception 'REPAIR_CHUNK_RANGE'; end if;
   select body into chunk from live_memory_private.concert_repair_chunks where task_id=t.id and part=p_part;
   if not found then raise exception 'REPAIR_CHUNK_MISSING'; end if;
   return jsonb_build_object('part',p_part,'body',replace(encode(chunk,'base64'),E'\n',''));
 end if;
 if p_action is distinct from 'finish' then raise exception 'REPAIR_ACTION'; end if;
 -- Readback only: no archive write, no client-supplied completion count.
 for p in select value from jsonb_array_elements(t.metadata) loop
   select ar.v3_revision,ar.payload,ar.deleted_at into r from public.live_memory_v3_secure_records ar where ar.user_id=u and ar.id=p->>'recordId';
   if not found or r.deleted_at is not null then conflicts:=conflicts+1;continue; end if;
   payload:=r.payload;
   ok:=(not p ? 'title' or payload->>'title'=p->>'title') and (not p ? 'date' or payload->>'date'=p->>'date') and (not p ? 'time' or payload->>'time'=p->>'time');
   for a in select value from jsonb_array_elements(p->'assets') loop
     if not exists(select 1 from jsonb_array_elements(coalesce(payload->'media','[]'::jsonb)) m
              where m->>'kind'=a->>'kind' and m->>'recordId'=p->>'recordId'
              and m->>'storagePath' ~ ('/'||(a->>'sha256')||'[.](jpg|jpeg|png|webp)$')
              and left(m->>'storagePath',37)=u::text||'/'
              and exists(select 1 from storage.objects o where o.bucket_id='echo-v3-media-staging' and o.name=m->>'storagePath')) then ok:=false; end if;
   end loop;
   if ok is true then done:=done+1;
   elsif r.v3_revision::text is distinct from t.revisions->>(p->>'recordId') then conflicts:=conflicts+1;
   else pending:=pending+1; end if;
 end loop;
 next_state:=case when pending=0 and conflicts=0 then 'complete' when pending=0 or t.attempts>=3 then 'attention' else 'ready' end;
 update live_memory_private.concert_repair_tasks set state=next_state,done_count=done,conflict_count=conflicts,pending_count=pending,
  lease_id=null,lease_until=null,retry_after=now()+interval '2 minutes',
  finished_at=case when next_state in ('complete','attention') then now() else null end where id=t.id;
 -- Completion is auditable; private image payload no longer needs retention.
 if next_state in ('complete','attention') then delete from live_memory_private.concert_repair_chunks where task_id=t.id; end if;
 return jsonb_build_object('state',next_state,'done',done,'conflicts',conflicts,'pending',pending);
end $$;
revoke all on function live_memory_private.concert_repair_request(text,uuid,uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function live_memory_private.concert_repair_request(text,uuid,uuid,uuid,integer) to authenticated;
