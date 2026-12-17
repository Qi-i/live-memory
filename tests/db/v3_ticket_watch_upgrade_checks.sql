-- Use only after the CI fixture and migrations 015 through 027. Roll back all
-- synthetic rows/schema at the end; never run this in a real account database.
\set ON_ERROR_STOP on
begin;
create table auth.users(id uuid primary key);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb);
$$;
grant execute on function auth.jwt() to anon,authenticated;
insert into auth.users values
  ('92800000-0000-4000-8000-000000000001'), ('92800000-0000-4000-8000-000000000002');
insert into public.echo_text_backups(user_id,id,payload)
values ('92800000-0000-4000-8000-000000000001','staging-legacy-028','{"id":"staging-legacy-028","title":"Synthetic legacy archive","media":[]}');
set local role authenticated;
select set_config('request.jwt.claim.sub','92800000-0000-4000-8000-000000000001',true);
select * from public.live_memory_v3_cas_secure_account(
  'staging-secure-028','{"id":"staging-secure-028","title":"Synthetic V3 archive","media":[]}',
  null,'92800000-0000-4000-8000-000000000001');
reset role;
create temp table fixture_028_before as
select (select to_jsonb(t) from public.echo_text_backups t where t.id='staging-legacy-028') as legacy,
       (select to_jsonb(t) from public.live_memory_v3_secure_records t where t.id='staging-secure-028') as secure;
\ir ../../supabase/migrations/028_ticket_watch_account.sql
do $$
begin
  if not exists (
    select 1 from fixture_028_before s
    where s.legacy is not null and s.secure is not null
      and s.legacy = (select to_jsonb(t) from public.echo_text_backups t where t.id='staging-legacy-028')
      and s.secure = (select to_jsonb(t) from public.live_memory_v3_secure_records t where t.id='staging-secure-028')
  ) then raise exception '028 changed existing archive rows'; end if;
  if has_table_privilege('authenticated','live_memory_watch_private.entries','select')
    or has_function_privilege('anon','public.live_memory_ticket_watch_list_v1(uuid,uuid,integer)','execute')
    or has_function_privilege('anon','public.live_memory_ticket_watch_purchase_v1(uuid,uuid,uuid,uuid,jsonb)','execute')
  then raise exception '028 exposed a private table or RPC'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','92800000-0000-4000-8000-000000000001',true);
do $$
declare a constant uuid := '92800000-0000-4000-8000-000000000001';
        b constant uuid := '92800000-0000-4000-8000-000000000002';
        k constant uuid := '92800000-0000-4000-8000-000000000010';
        r constant uuid := '92800000-0000-4000-8000-000000000020';
        y constant jsonb := '{"name":"Synthetic watch","artist":"","city":"Beijing","status":"announced",
          "platform":"","customPlatform":"","sourceKind":"unverified","sourceUrl":"","saleTime":"","offsets":[]}';
        saved record;
begin
  if public.live_memory_v3_mode_account() <> 'v2' then raise exception 'Migration activated a legacy writer'; end if;
  select * into strict saved from public.live_memory_ticket_watch_cas_v1(a,k,null,r,y);
  if saved.id is distinct from k or saved.revision is distinct from r or saved.payload is distinct from y
    then raise exception 'Bad staging CAS receipt'; end if;
  begin
    perform public.live_memory_ticket_watch_purchase_v1(a,k,r,'92800000-0000-4000-8000-000000000021',
      jsonb_build_object('id','record-'||k,'media','[]'::jsonb));
    raise exception 'Legacy account purchase bypassed the V3 fence';
  exception when insufficient_privilege then
    if sqlerrm <> 'TICKET_WATCH_ARCHIVE_V3_REQUIRED' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub',b::text,true);
  if exists(select 1 from public.live_memory_ticket_watch_list_v1(b)) then raise exception 'Cross-account watch disclosure'; end if;
  begin
    perform public.live_memory_ticket_watch_list_v1(a);
    raise exception 'Expected account mismatch denial';
  exception when insufficient_privilege then
    if sqlerrm <> 'TICKET_WATCH_ACCOUNT_CHANGED' then raise; end if;
  end;
end $$;
reset role;
rollback;
\echo '027 -> 028 isolated upgrade, exact archive preservation, owner separation and V3 purchase guard verified.'
