-- Opt-in account ticket watch. Isolated from archive rows, source backup exports
-- and all personal cloud owner-key routes. Apply under a reviewed DB migration.
create schema if not exists live_memory_watch_private;
revoke all on schema live_memory_watch_private from public, anon, authenticated;
grant usage on schema live_memory_watch_private to authenticated;

create table if not exists live_memory_watch_private.entries (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  revision uuid not null,
  payload jsonb, -- SQL NULL is a retained, non-resurrectable tombstone.
  primary key (owner_id, id)
);
alter table live_memory_watch_private.entries enable row level security;
revoke all on table live_memory_watch_private.entries from public, anon, authenticated;

create or replace function live_memory_watch_private.validate_payload(p jsonb)
returns void language plpgsql security invoker set search_path = pg_catalog as $$
declare
  k text; v jsonb; d text; t text;
begin
  if p is null then return; end if;
  if jsonb_typeof(p) <> 'object' or octet_length(p::text) > 16384
     or p - array['name','artist','city','venue','status','platform','customPlatform','sourceKind',
                  'sourceUrl','saleTime','offsets','sessions','tiers','archivedId','closed'] <> '{}'::jsonb
     or not p ?& array['name','artist','city','status','platform','customPlatform','sourceKind','sourceUrl','saleTime','offsets'] then
    raise exception 'TICKET_WATCH_INVALID_PAYLOAD' using errcode='22023';
  end if;
  foreach k in array array['name','artist','city','venue','status','platform','customPlatform','sourceKind','sourceUrl','saleTime','archivedId'] loop
    if p ? k and jsonb_typeof(p->k) <> 'string' then
      raise exception 'TICKET_WATCH_INVALID_TEXT' using errcode='22023';
    end if;
  end loop;
  if btrim(p->>'name') = '' or length(p->>'name') > 100 or length(p->>'artist') > 80
     or length(p->>'city') > 40 or length(p->>'venue') > 160 or length(p->>'customPlatform') > 40
     or (p->>'status') not in ('unannounced','announced','scheduled')
     or (p->>'platform') not in ('','大麦','纷玩岛','票星球','猫眼','携程','自定义')
     or ((p->>'platform' = '自定义') <> (btrim(p->>'customPlatform') <> ''))
     or (p->>'sourceKind') not in ('official','unverified')
     or (p->>'sourceKind' = 'official' and p->>'sourceUrl' = '')
     or (p->>'sourceUrl' <> '' and (length(p->>'sourceUrl') > 2048 or p->>'sourceUrl' !~ '^https://[^/?#@[:space:]]+([/?#][^[:space:]]*)?$'))
     or (p ? 'closed' and p->'closed' <> 'true'::jsonb)
     or (p ? 'archivedId' and (p ? 'closed' or p->>'archivedId' !~ '^(record-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^[0-9a-f]{32}$')) then
    raise exception 'TICKET_WATCH_INVALID_FIELDS' using errcode='22023';
  end if;
  if p->>'status' = 'scheduled' then
    d := p->>'saleTime';
    if d !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]$'
       or to_char(d::timestamp, 'YYYY-MM-DD"T"HH24:MI') <> d then
      raise exception 'TICKET_WATCH_INVALID_SALE_TIME' using errcode='22023';
    end if;
  elsif p->>'saleTime' <> '' then
    raise exception 'TICKET_WATCH_INVALID_SALE_TIME' using errcode='22023';
  end if;
  if jsonb_typeof(p->'offsets') <> 'array' or jsonb_array_length(p->'offsets') > 64
     or (p ? 'sessions' and (jsonb_typeof(p->'sessions') <> 'array' or jsonb_array_length(p->'sessions') > 120))
     or (p ? 'tiers' and (jsonb_typeof(p->'tiers') <> 'array' or jsonb_array_length(p->'tiers') > 80)) then
    raise exception 'TICKET_WATCH_INVALID_LIST' using errcode='22023';
  end if;
  for v in select value from jsonb_array_elements(p->'offsets') loop
    if jsonb_typeof(v) <> 'number' or (v #>> '{}') !~ '^[0-9]{1,5}$' or (v #>> '{}')::int not between 1 and 10080 then
      raise exception 'TICKET_WATCH_INVALID_OFFSET' using errcode='22023';
    end if;
  end loop;
  for v in select value from jsonb_array_elements(p->'sessions') loop
    if jsonb_typeof(v) <> 'object' or v - array['date','time'] <> '{}'::jsonb
       or not v ?& array['date','time'] or jsonb_typeof(v->'date') <> 'string' or jsonb_typeof(v->'time') <> 'string' then
      raise exception 'TICKET_WATCH_INVALID_SESSION' using errcode='22023';
    end if;
    d := v->>'date'; t := v->>'time';
    if d !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' or to_char(d::date, 'YYYY-MM-DD') <> d
       or (t <> '' and t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then
      raise exception 'TICKET_WATCH_INVALID_SESSION' using errcode='22023';
    end if;
  end loop;
  for v in select value from jsonb_array_elements(p->'tiers') loop
    if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric <= 0 or (v #>> '{}')::numeric >= 100000 then
      raise exception 'TICKET_WATCH_INVALID_TIER' using errcode='22023';
    end if;
  end loop;
end; $$;
revoke all on function live_memory_watch_private.validate_payload(jsonb) from public, anon, authenticated;

-- Definer helpers reside only in a non-exposed schema; fixed search path,
-- JWT ownership and assertion checked on every operation. Authenticated
-- clients receive no direct read/write grant on the private table.
create or replace function live_memory_watch_private.list_v1(
  p_expected_user uuid, p_after uuid, p_limit integer
) returns table(id uuid, revision uuid, payload jsonb)
language plpgsql stable security definer set search_path = pg_catalog as $$
declare u uuid := (select auth.uid());
begin
  if u is null or u is distinct from p_expected_user
     or coalesce((select auth.jwt())->>'is_anonymous','false') = 'true' then
    raise exception 'TICKET_WATCH_ACCOUNT_CHANGED' using errcode='42501';
  end if;
  return query select e.id,e.revision,e.payload from live_memory_watch_private.entries e
    where e.owner_id=u and (p_after is null or e.id>p_after)
    order by e.id limit greatest(1,least(coalesce(p_limit,200),200));
end; $$;

create or replace function live_memory_watch_private.cas_v1(
  p_expected_user uuid, p_id uuid, p_expected_revision uuid, p_revision uuid, p_payload jsonb
) returns table(id uuid, revision uuid, payload jsonb)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  u uuid := (select auth.uid());
  previous live_memory_watch_private.entries%rowtype;
begin
  if u is null or u is distinct from p_expected_user
     or coalesce((select auth.jwt())->>'is_anonymous','false') = 'true' then
    raise exception 'TICKET_WATCH_ACCOUNT_CHANGED' using errcode='42501';
  end if;
  if p_id is null or p_revision is null or (p_expected_revision is null and p_payload is null) then
    raise exception 'TICKET_WATCH_INVALID_MUTATION' using errcode='22023';
  end if;
  perform live_memory_watch_private.validate_payload(p_payload);
  perform pg_advisory_xact_lock(hashtextextended(u::text || ':live-memory-watch:' || p_id::text,0));
  select e.* into previous from live_memory_watch_private.entries e where e.owner_id=u and e.id=p_id;
  if previous.revision=p_revision then
    if previous.payload is distinct from p_payload then
      raise exception 'TICKET_WATCH_REVISION_CONFLICT' using errcode='P0001';
    end if;
    return query select p_id, p_revision, previous.payload;
    return;
  end if;
  if previous.revision is distinct from p_expected_revision
     or (previous.revision is not null and previous.payload is null)
     or (p_payload is not null and (previous.payload ? 'closed' or previous.payload ? 'archivedId')) then
    raise exception 'TICKET_WATCH_REVISION_CONFLICT' using errcode='P0001';
  end if;
  if p_payload ? 'archivedId' and public.live_memory_v3_mode_account() is distinct from 'v3' then
    raise exception 'TICKET_WATCH_ARCHIVE_V3_REQUIRED' using errcode='42501';
  end if;
  if p_payload ? 'archivedId' and not exists (
    select 1 from public.live_memory_v3_secure_records e
      where e.user_id=u and e.id=p_payload->>'archivedId' and e.deleted_at is null
  ) then
    raise exception 'TICKET_WATCH_ARCHIVE_NOT_FOUND' using errcode='22023';
  end if;
  insert into live_memory_watch_private.entries as e(owner_id,id,revision,payload)
    values(u,p_id,p_revision,p_payload)
    on conflict on constraint entries_pkey do update set revision=excluded.revision, payload=excluded.payload;
  return query select p_id,p_revision,p_payload;
end; $$;

revoke all on function live_memory_watch_private.list_v1(uuid,uuid,integer) from public, anon;
revoke all on function live_memory_watch_private.cas_v1(uuid,uuid,uuid,uuid,jsonb) from public, anon;
grant execute on function live_memory_watch_private.list_v1(uuid,uuid,integer) to authenticated;
grant execute on function live_memory_watch_private.cas_v1(uuid,uuid,uuid,uuid,jsonb) to authenticated;

create or replace function public.live_memory_ticket_watch_list_v1(
  p_expected_user uuid, p_after uuid default null, p_limit integer default 200
) returns table(id uuid, revision uuid, payload jsonb)
language sql stable security invoker set search_path = pg_catalog as $$
  select * from live_memory_watch_private.list_v1(p_expected_user,p_after,p_limit)
$$;

create or replace function public.live_memory_ticket_watch_cas_v1(
  p_expected_user uuid, p_id uuid, p_expected_revision uuid, p_revision uuid, p_payload jsonb
) returns table(id uuid, revision uuid, payload jsonb)
language sql security invoker set search_path = pg_catalog as $$
  select * from live_memory_watch_private.cas_v1(p_expected_user,p_id,p_expected_revision,p_revision,p_payload)
$$;

revoke all on function public.live_memory_ticket_watch_list_v1(uuid,uuid,integer) from public, anon;
revoke all on function public.live_memory_ticket_watch_cas_v1(uuid,uuid,uuid,uuid,jsonb) from public, anon;
grant execute on function public.live_memory_ticket_watch_list_v1(uuid,uuid,integer) to authenticated;
grant execute on function public.live_memory_ticket_watch_cas_v1(uuid,uuid,uuid,uuid,jsonb) to authenticated;

-- Change watch and secure-account archive in one transaction. The wrapper
-- uses the existing INVOKER V3 CAS under the caller's JWT and permissions.
alter table live_memory_watch_private.entries add column if not exists purchase_digest bytea;

create or replace function live_memory_watch_private.purchase_snapshot_v1(
  p_expected_user uuid, p_id uuid, p_expected_revision uuid, p_revision uuid, p_digest bytea
) returns table(id uuid,revision uuid,payload jsonb)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  u uuid := (select auth.uid());
  e live_memory_watch_private.entries%rowtype;
begin
  if u is null or u is distinct from p_expected_user
     or coalesce((select auth.jwt())->>'is_anonymous','false') = 'true' then
    raise exception 'TICKET_WATCH_ACCOUNT_CHANGED' using errcode='42501';
  end if;
  if p_id is null or p_revision is null or p_expected_revision is null or p_digest is null then
    raise exception 'TICKET_WATCH_INVALID_MUTATION' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text || ':live-memory-watch:' || p_id::text,0));
  select w.* into e from live_memory_watch_private.entries w where w.owner_id=u and w.id=p_id;
  if (e.revision=p_revision and e.purchase_digest=p_digest and e.payload->>'archivedId'='record-'||p_id::text)
     or (e.revision=p_expected_revision and p_revision<>p_expected_revision
         and e.payload is not null and not (e.payload ? 'closed' or e.payload ? 'archivedId')) then
    return query select p_id,e.revision,e.payload;
    return;
  end if;
  raise exception 'TICKET_WATCH_REVISION_CONFLICT' using errcode='P0001';
end; $$;

create or replace function live_memory_watch_private.purchase_commit_v1(
  p_expected_user uuid, p_id uuid, p_expected_revision uuid, p_revision uuid, p_digest bytea
) returns table(id uuid,revision uuid,payload jsonb)
language plpgsql security definer set search_path = pg_catalog as $$
declare next_payload jsonb; seen_revision uuid;
begin
  select s.payload,s.revision into next_payload,seen_revision
    from live_memory_watch_private.purchase_snapshot_v1(p_expected_user,p_id,p_expected_revision,p_revision,p_digest) s;
  if seen_revision=p_revision then
    return query select p_id,p_revision,next_payload;
    return;
  end if;
  next_payload := next_payload || jsonb_build_object('archivedId','record-'||p_id::text);
  perform live_memory_watch_private.cas_v1(p_expected_user,p_id,p_expected_revision,p_revision,next_payload);
  update live_memory_watch_private.entries e set purchase_digest=p_digest
    where e.owner_id=(select auth.uid()) and e.id=p_id;
  return query select p_id,p_revision,next_payload;
end; $$;

create or replace function public.live_memory_ticket_watch_purchase_v1(
  p_expected_user uuid, p_id uuid, p_expected_revision uuid, p_revision uuid, p_record jsonb
) returns table(id uuid,revision uuid,payload jsonb)
language plpgsql security invoker set search_path = pg_catalog as $$
declare
  archive_id text := 'record-' || p_id::text;
  purchase_hash bytea; seen_revision uuid; seen_payload jsonb;
begin
  if jsonb_typeof(p_record) is distinct from 'object' or p_record->>'id' is distinct from archive_id
     or octet_length(p_record::text)>32768
     or p_record->'media' is distinct from '[]'::jsonb
     or p_record ?| array['deletedAt','mediaTombstones','assistance'] then
    raise exception 'TICKET_WATCH_INVALID_PURCHASE' using errcode='22023';
  end if;
  purchase_hash:=sha256(convert_to(p_record::text,'UTF8'));
  select w.revision,w.payload into seen_revision,seen_payload
    from live_memory_watch_private.purchase_snapshot_v1(p_expected_user,p_id,p_expected_revision,p_revision,purchase_hash) w;
  if seen_revision=p_revision then
    return query select p_id,p_revision,seen_payload;
    return;
  end if;
  if public.live_memory_v3_mode_account() is distinct from 'v3' then
    raise exception 'TICKET_WATCH_ARCHIVE_V3_REQUIRED' using errcode='42501';
  end if;
  perform public.live_memory_v3_cas_secure_account(archive_id,p_record,null,p_expected_user);
  return query select * from live_memory_watch_private.purchase_commit_v1(p_expected_user,p_id,p_expected_revision,p_revision,purchase_hash);
end; $$;

revoke all on function live_memory_watch_private.purchase_snapshot_v1(uuid,uuid,uuid,uuid,bytea) from public,anon;
revoke all on function live_memory_watch_private.purchase_commit_v1(uuid,uuid,uuid,uuid,bytea) from public,anon;
revoke all on function public.live_memory_ticket_watch_purchase_v1(uuid,uuid,uuid,uuid,jsonb) from public,anon;
grant execute on function live_memory_watch_private.purchase_snapshot_v1(uuid,uuid,uuid,uuid,bytea) to authenticated;
grant execute on function live_memory_watch_private.purchase_commit_v1(uuid,uuid,uuid,uuid,bytea) to authenticated;
grant execute on function public.live_memory_ticket_watch_purchase_v1(uuid,uuid,uuid,uuid,jsonb) to authenticated;
