// Runs the real watch and secure-archive SQL in in-memory PostgreSQL. No
// Supabase URL, keys, or account data are read. Supabase auth/storage are faked.
// Setup (does not touch the app dependency graph):
//   npm install --prefix node_modules/.suite-ticket-watch-db --no-save --package-lock=false @electric-sql/pglite@0.6.3
// Run:
//   node --test scripts/ticket-watch-db-acceptance.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "../node_modules/.suite-ticket-watch-db/node_modules/@electric-sql/pglite/dist/index.js";

const uuid = (prefix, n) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const accountA = uuid("a", 1);
const accountB = uuid("a", 2);
const accountAnon = uuid("a", 3);
const accountLegacy = uuid("a", 4);
const web = { account: accountA };
const android = { account: accountA };
const other = { account: accountB };
const anon = { account: accountAnon, anonymous: true };
const unsigned = { role: "anon" };
const legacy = { account: accountLegacy };
const id = n => uuid("b", n);
const rev = n => uuid("c", n);
const privateNote = "SYNTHETIC_LOCAL_ASSISTANCE_NOTE";
const origin = Object.freeze({
  name: "合成演出",
  artist: "演出测试",
  city: "北京",
  venue: "合成场馆",
  status: "scheduled",
  platform: "大麦",
  customPlatform: "",
  sourceKind: "official",
  sourceUrl: "https://example.org/listing",
  saleTime: "2030-06-01T10:00",
  offsets: [1440, 20, 15],
  sessions: [{ date: "2030-07-01", time: "19:00" }, { date: "2030-07-02", time: "" }],
  tiers: [280, 480, 680],
});

let db;
before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    create function auth.jwt() returns jsonb language sql stable as
      'select coalesce(nullif(current_setting(''request.jwt.claims'', true), ''''), ''{}'')::jsonb';
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid(), auth.jwt() to anon, authenticated;
    create schema storage;
    create table storage.objects (bucket_id text not null, name text not null);
    grant usage on schema storage to authenticated;
    grant select on storage.objects to authenticated;
    create function public.live_memory_owner_key() returns text language sql stable as
      'select ''''::text';
    create table public.echo_text_backups (
      user_id uuid not null, id text not null, payload jsonb not null,
      v3_revision bigint not null default 1, primary key (user_id,id));
    alter table public.echo_text_backups enable row level security;
    create policy fixture_legacy_read on public.echo_text_backups for select to authenticated
      using (user_id=(select auth.uid()));
    grant select on public.echo_text_backups to authenticated;
  `);
  await db.query("insert into auth.users values ($1),($2),($3),($4)", [accountA, accountB, accountAnon, accountLegacy]);
  for (const path of ["018_v3_server_cutover_fence.sql", "025_v3_authenticated_full_media_archive.sql",
    "026_v3_verified_account_cutover_approval.sql", "027_v3_legacy_cdn_media_reference_compat.sql"]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${path}`, import.meta.url), "utf8"));
  }
  const migration = await readFile(process.env.TICKET_WATCH_LOCAL_SQL ??
    new URL("../supabase/migrations/028_ticket_watch_account.sql", import.meta.url), "utf8");
  await db.exec(migration);
  // Activate only the two synthetic accounts via the real audited writer
  // RPC. A separate account intentionally remains on the legacy writer.
  for (const client of [web, other]) {
    await as(client, "select * from public.live_memory_v3_cas_secure_account($1,$2,null,$3)",
      ["fixture-v3-ready", JSON.stringify({ id: "fixture-v3-ready", media: [] }), client.account]);
    const [{ legacy_digest, mirror_digest }] = await as(client,
      "select * from public.live_memory_v3_secure_account_readiness()");
    await db.query(`insert into public.live_memory_v3_cutover_approvals
      (user_id,legacy_digest,mirror_digest,full_backup_verified,media_bytes_verified,personal_sources_verified)
      values ($1,$2,$3,true,true,true)`, [client.account, legacy_digest, mirror_digest]);
    assert.deepEqual(await as(client, "select public.live_memory_v3_activate_account() as mode"), [{ mode: "v3" }]);
  }
});
after(async () => { await db?.close(); });

const as = (client, sql, values = []) => db.transaction(async (tx) => {
  await tx.exec(client.role === "anon" ? "set local role anon" : "set local role authenticated");
  await tx.query(
    "select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)",
    [client.account ?? "", JSON.stringify({ is_anonymous: client.anonymous === true })],
  );
  return (await tx.query(sql, values)).rows;
});
const list = (client, { expected = client.account, after = null, limit = 200 } = {}) =>
  as(client, "select * from public.live_memory_ticket_watch_list_v1($1,$2,$3)", [expected, after, limit]);
const mutate = (client, key, expectedRevision, revision, payload, expected = client.account) =>
  as(client, "select * from public.live_memory_ticket_watch_cas_v1($1,$2,$3,$4,$5)",
    [expected, key, expectedRevision, revision, payload === null ? null : JSON.stringify(payload)]);
const purchase = (client, key, expectedRevision, revision, record, expected = client.account) =>
  as(client, "select * from public.live_memory_ticket_watch_purchase_v1($1,$2,$3,$4,$5)",
    [expected, key, expectedRevision, revision, JSON.stringify(record)]);
const archiveFor = (client, key) =>
  as(client, "select id,payload,v3_revision::int from public.live_memory_v3_secure_records where id=$1",
    [`record-${key}`]);
const sampleArchive = key => ({ id: `record-${key}`, title: origin.name, media: [], boughtPrice: 480 });
const sqlError = (code, message) => error => error?.code === code && (!message || error.message.includes(message));
const conflict = sqlError("P0001", "TICKET_WATCH_REVISION_CONFLICT");
const wrongAccount = sqlError("42501", "TICKET_WATCH_ACCOUNT_CHANGED");

test("web and Android read the same account, other users only see their own rows", async () => {
  const [created] = await mutate(web, id(1), null, rev(1), origin);
  assert.deepEqual(created, { id: id(1), revision: rev(1), payload: origin });
  assert.deepEqual(await list(android), [created]);
  assert.deepEqual(await list(other), []);
  await assert.rejects(list(other, { expected: accountA }), wrongAccount);
  await assert.rejects(mutate(other, id(1), rev(1), rev(2), origin, accountA), wrongAccount);
  const own = { ...origin, name: "另一账户的合成演出" };
  const [ownRow] = await mutate(other, id(1), null, rev(2), own);
  assert.deepEqual(await list(other), [ownRow]);
  assert.deepEqual(await list(web), [created]);
});

test("an anonymous Supabase session, unsigned client and direct table access are denied", async () => {
  await assert.rejects(list(anon), wrongAccount);
  await assert.rejects(mutate(anon, id(2), null, rev(3), origin), wrongAccount);
  await assert.rejects(list(unsigned, { expected: accountA }), sqlError("42501"));
  await assert.rejects(as(web, "select count(*) from live_memory_watch_private.entries"), sqlError("42501"));
});

test("a local migrated row is only shared after the explicit CAS, and retries are safe", async () => {
  const localOnly = { ...origin, name: "选择迁移的合成演出", assistance: privateNote };
  const { assistance, ...shareable } = localOnly;
  assert.equal(assistance, privateNote);
  assert.ok(!(await list(android)).some(row => row.id === id(3)));
  await assert.rejects(mutate(web, id(3), null, rev(4), localOnly), sqlError("22023", "TICKET_WATCH_INVALID_PAYLOAD"));
  assert.ok(!(await list(android)).some(row => row.id === id(3)));
  const first = await mutate(web, id(3), null, rev(4), shareable);
  assert.deepEqual(await mutate(web, id(3), null, rev(4), shareable), first);
  assert.ok(!JSON.stringify(await list(android)).includes(privateNote));
  assert.equal((await list(android)).filter(row => row.id === id(3)).length, 1);
  await assert.rejects(mutate(web, id(3), null, rev(5), shareable), conflict);
  await assert.rejects(mutate(web, id(3), null, rev(4), { ...shareable, city: "上海" }), conflict);
});

test("a stale revision fails without changing the winning record or resurrecting a deletion", async () => {
  await mutate(web, id(4), null, rev(6), origin);
  const [old] = (await list(android)).filter(row => row.id === id(4));
  const updated = { ...origin, saleTime: "2030-06-03T09:00", offsets: [20, 15] };
  await mutate(web, id(4), rev(6), rev(7), updated);
  await assert.rejects(mutate(android, id(4), old.revision, rev(8), { ...origin, city: "杭州" }), conflict);
  assert.deepEqual((await list(android)).find(row => row.id === id(4)).payload, updated);
  const deletion = await mutate(android, id(4), rev(7), rev(9), null);
  assert.deepEqual(deletion, [{ id: id(4), revision: rev(9), payload: null }]);
  assert.deepEqual(await mutate(android, id(4), rev(7), rev(9), null), deletion);
  assert.deepEqual((await list(web)).find(row => row.id === id(4)), deletion[0]);
  await assert.rejects(mutate(web, id(4), rev(9), rev(10), origin), conflict);
});

test("cursor lists all own rows once, including tombstones", async () => {
  const all = await list(web);
  const paged = [];
  let after = null;
  for (let i = 0; i <= all.length; i++) {
    const page = await list(android, { after, limit: 1 });
    if (!page.length) break;
    paged.push(...page);
    after = page[0].id;
  }
  assert.deepEqual(paged, all);
  assert.ok(all.some(row => row.payload === null));
});

test("a purchase and exact replay leave one owner-scoped archive and one terminal watch", async () => {
  const record = sampleArchive(id(5));
  await mutate(web, id(5), null, rev(11), origin);
  await mutate(other, id(5), null, rev(12), origin);
  await assert.rejects(purchase(other, id(5), rev(12), rev(13), record, accountA), wrongAccount);
  await assert.rejects(purchase(android, id(5), rev(11), rev(13), { ...record, assistance: privateNote }),
    sqlError("22023", "TICKET_WATCH_INVALID_PURCHASE"));
  assert.deepEqual(await archiveFor(web, id(5)), []);
  const [archived] = await purchase(android, id(5), rev(11), rev(14), record);
  assert.equal(archived.payload.archivedId, record.id);
  assert.deepEqual(await purchase(web, id(5), rev(11), rev(14), record), [archived]);
  await assert.rejects(purchase(web, id(5), rev(11), rev(15), record), conflict);
  await assert.rejects(purchase(web, id(5), rev(11), rev(14), { ...record, boughtPrice: 680 }), conflict);
  await assert.rejects(mutate(web, id(5), rev(14), rev(15), origin), conflict);
  assert.deepEqual(await archiveFor(web, id(5)), [{ id: record.id, payload: record, v3_revision: 1 }]);
  assert.deepEqual(await archiveFor(other, id(5)), []);
  await assert.rejects(mutate(other, id(5), rev(12), rev(15), { ...origin, archivedId: record.id }),
    sqlError("22023", "TICKET_WATCH_ARCHIVE_NOT_FOUND"));
});

test("terminal cancellation publishes the same reminder cancellation input on both clients", async () => {
  await mutate(android, id(6), null, rev(16), origin);
  await mutate(web, id(6), rev(16), rev(17), { ...origin, closed: true });
  const terminal = (await list(web)).filter(row => [id(5), id(6)].includes(row.id));
  assert.equal(terminal.length, 2);
  assert.deepEqual(terminal, (await list(android)).filter(row => [id(5), id(6)].includes(row.id)));
  // Terminal and tombstone data are the wire-level cancellation inputs.
  // Client-owned fixture tests must separately verify their scheduling adapters.
  assert.ok(terminal.every(row => row.payload.archivedId || row.payload.closed));
});

test("a stale watch or failing terminal write does not leave an orphan archive", async () => {
  await mutate(web, id(7), null, rev(18), origin);
  await assert.rejects(purchase(android, id(7), rev(19), rev(20), sampleArchive(id(7))), conflict);
  assert.deepEqual(await archiveFor(web, id(7)), []);
  await db.exec(`
    create function live_memory_watch_private.fixture_reject_archive()
    returns trigger language plpgsql as $$
    begin
      if new.payload ? 'archivedId' and new.id = '${id(7)}'::uuid then
        raise exception 'FIXTURE_TERMINAL_WRITE_FAILED' using errcode='P0001';
      end if;
      return new;
    end; $$;
    create trigger fixture_reject_archive before update on live_memory_watch_private.entries
      for each row execute function live_memory_watch_private.fixture_reject_archive();
  `);
  await assert.rejects(purchase(android, id(7), rev(18), rev(20), sampleArchive(id(7))),
    sqlError("P0001", "FIXTURE_TERMINAL_WRITE_FAILED"));
  assert.deepEqual(await archiveFor(web, id(7)), []);
  assert.deepEqual((await list(android)).find(row => row.id === id(7)),
    { id: id(7), revision: rev(18), payload: origin });
});

test("legacy accounts can share an active watch but cannot hide a purchase in the V3 mirror", async () => {
  assert.deepEqual(await as(legacy, "select public.live_memory_v3_mode_account() as mode"), [{ mode: "v2" }]);
  await mutate(legacy, id(8), null, rev(21), origin);
  await assert.rejects(purchase(legacy, id(8), rev(21), rev(22), sampleArchive(id(8))),
    sqlError("42501", "TICKET_WATCH_ARCHIVE_V3_REQUIRED"));
  assert.deepEqual(await archiveFor(legacy, id(8)), []);
  assert.deepEqual((await list(legacy)).find(row => row.id === id(8)),
    { id: id(8), revision: rev(21), payload: origin });
});
