-- Authenticated, finite, management-sealed time repair consumer.
-- No public archive write surface is added: the existing owner CAS/trigger
-- performs the only business write with the real request auth.uid().
create function live_memory_private.apply_sealed_time_repair(p_expected_user uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 u uuid:=(select auth.uid());
 t live_memory_private.concert_repair_tasks%rowtype;
 p jsonb; r record; receipt record; confirm record; next_payload jsonb;
 pid text; expected_revision bigint; conflict boolean:=false;
begin
 if u is null or u is distinct from p_expected_user then
   raise exception 'REPAIR_AUTH_REQUIRED' using errcode='42501';
 end if;
 if public.live_memory_v3_mode_account() is distinct from 'v3' then
   return jsonb_build_object('state','noop','done',0,'conflicts',0,'pending',0);
 end if;
 -- Only an unleased, sealed, exactly single time-only task. Other queue
 -- consumers can still claim media tasks; an active Web lease wins.
 select * into t from live_memory_private.concert_repair_tasks
 where owner_id=u and state='ready' and attempts<3 and sealed_at is not null
 and lease_id is null and lease_until is null and nullif(btrim(approval_ref),'') is not null
 and expires_at>clock_timestamp() and (retry_after is null or retry_after<=clock_timestamp())
 and case when jsonb_typeof(metadata)='array' then jsonb_array_length(metadata)=1 else false end
 and (metadata->0) ? 'time'
 order by created_at,id limit 1 for update skip locked;
 if not found then
   return jsonb_build_object('state','noop','done',0,'conflicts',0,'pending',0);
 end if;
 p:=t.metadata->0; pid:=p->>'recordId';
 -- Repeat the authority whitelist independently; never accept event/time
 -- data from a caller. The only source is the immutable sealed task.
 if jsonb_typeof(p) is distinct from 'object'
 or p-ARRAY['recordId','expected','time','timeSource','assets']<>'{}'::jsonb
 or coalesce(length(pid),0) not between 1 and 512
 or jsonb_typeof(p->'expected') is distinct from 'object'
 or (p->'expected')-ARRAY['title','date','city','venue','time']<>'{}'::jsonb
 or exists(select 1 from unnest(ARRAY['title','date','city','venue','time']) k where jsonb_typeof(p->'expected'->k) is distinct from 'string')
 or jsonb_typeof(p->'time') is distinct from 'string'
 or coalesce(p->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
 or coalesce(p->'expected'->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
 or p->>'time'=p->'expected'->>'time'
 or jsonb_typeof(p->'timeSource') is distinct from 'string'
 or coalesce(p->>'timeSource','') !~ '^https://[^[:space:]"<>]+$'
 or length(p->>'timeSource')>4096 or p->'assets' is distinct from '[]'::jsonb
 or jsonb_typeof(t.revisions) is distinct from 'object'
 or t.revisions-ARRAY[pid]<>'{}'::jsonb
 or coalesce(t.revisions->>pid,'') !~ '^[1-9][0-9]{0,17}$'
 then raise exception 'REPAIR_TIME_SEAL_INVALID'; end if;
 expected_revision:=(t.revisions->>pid)::bigint;
 select ar.payload,ar.v3_revision,ar.deleted_at into r
 from public.live_memory_v3_secure_records ar where ar.user_id=u and ar.id=pid;
 if not found or r.deleted_at is not null
 or r.v3_revision is distinct from expected_revision
 or r.payload->>'id' is distinct from pid
 or exists(select 1 from unnest(ARRAY['title','date','city','venue','time']) k
           where r.payload->>k is distinct from p->'expected'->>k)
 then conflict:=true;
 else
   if t.expires_at<=clock_timestamp() then
     return jsonb_build_object('state','noop','done',0,'conflicts',0,'pending',0);
   end if;
   next_payload:=jsonb_set(jsonb_set(r.payload,'{time}',p->'time'),
      '{updatedAt}',to_jsonb(to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
   begin
     select c.id,c.payload,c.v3_revision into strict receipt
     from public.live_memory_v3_cas_secure_account(pid,next_payload,expected_revision,u) c;
     if receipt.id is distinct from pid or receipt.payload is distinct from next_payload
        or receipt.v3_revision is distinct from expected_revision+1
     then raise exception 'REPAIR_TIME_CAS_RECEIPT'; end if;
     select ar.payload,ar.v3_revision,ar.deleted_at into strict confirm
     from public.live_memory_v3_secure_records ar where ar.user_id=u and ar.id=pid;
     if confirm.payload is distinct from next_payload or confirm.v3_revision is distinct from expected_revision+1
        or confirm.deleted_at is not null
     then raise exception 'REPAIR_TIME_READBACK'; end if;
   exception when sqlstate 'P0001' then
     if sqlerrm='V3_SECURE_REVISION_CONFLICT' then conflict:=true; else raise; end if;
   end;
 end if;
 -- Only this exact task is completed. Any unexpected error rolls back both
 -- the canonical CAS and this status transition.
 update live_memory_private.concert_repair_tasks set
   state=case when conflict then 'attention' else 'complete' end,
   attempts=attempts+1,done_count=case when conflict then 0 else 1 end,
   conflict_count=case when conflict then 1 else 0 end,pending_count=0,
   lease_id=null,lease_until=null,finished_at=clock_timestamp()
 where id=t.id and owner_id=u;
 delete from live_memory_private.concert_repair_chunks where task_id=t.id;
 return jsonb_build_object('state',case when conflict then 'attention' else 'complete' end,
   'done',case when conflict then 0 else 1 end,'conflicts',case when conflict then 1 else 0 end,'pending',0);
end $$;
revoke all on function live_memory_private.apply_sealed_time_repair(uuid) from public,anon,authenticated,service_role;
grant execute on function live_memory_private.apply_sealed_time_repair(uuid) to authenticated;

create function public.live_memory_apply_sealed_time_repair_v1(p_expected_user uuid)
returns jsonb language sql security invoker set search_path=pg_catalog as $$
 select live_memory_private.apply_sealed_time_repair(p_expected_user)
$$;
revoke all on function public.live_memory_apply_sealed_time_repair_v1(uuid) from public,anon,authenticated,service_role;
grant execute on function public.live_memory_apply_sealed_time_repair_v1(uuid) to authenticated;
