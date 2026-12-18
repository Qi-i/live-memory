# Account ticket watch v1

Account watch uses the same Live Memory signed-in account as archive V3. Device
mode stays local. Enable the Web UI only after the staged database check by
setting `VITE_TICKET_WATCH_ACCOUNT_V1=1`; unset by default. Old account-browser
lists are available separately and never uploaded automatically. Account mode
requires one verified initial list to establish a baseline.

The manual GitHub Pages workflow sets this flag only when
`enable_account_ticket_watch` is explicitly checked. Its default is off.
For a Web rollback, rebuild with that input off; leave the additive database
schema and its existing records in place. Other QiSuite entry points use
their own rollout toggle and should follow the tested Live Memory destination.

- Apply additive migration `028_ticket_watch_account.sql` in a staging project
  with migrations 025–027 present. Do not expose `live_memory_watch_private` via
  Data API. Verify RLS/direct grants and owner-scoped RPC calls with two staged
  authenticated identities plus anonymous. Test archive V3 writer cutover on the
  staged account separately before accepting purchase writes.
- List RPC `live_memory_ticket_watch_list_v1(p_expected_user,p_after,p_limit)`
  returns at most 200 `{id,revision,payload}` rows in ascending UUID order;
  `p_after` is exclusive. `payload=null` means a retained tombstone.
- CAS RPC `live_memory_ticket_watch_cas_v1` accepts `p_expected_user,p_id,
  p_expected_revision,p_revision,p_payload`. Create expects a null baseline.
  Edit or delete expects the observed revision. Client-minted mutation UUID stays
  identical on retry; same revision and canonical JSON replay returns the same
  committed row. A stale or resurrecting mutation fails with
  `P0001/TICKET_WATCH_REVISION_CONFLICT`. The expected account merely fences
  session changes; the actual owner always comes from the signed-in JWT.
- Payload includes name, artist, city, sale status, ticket listing platform,
  custom platform, event URL, source mark, Beijing sale time, and offsets.
  It optionally includes performance sessions, price tiers, venue, and a
  terminal linked archive ID or `closed:true`. It excludes device-only notes,
  actual purchase details, and any bookkeeping. The archive is authoritative
  for actual purchased platform, date, and price.
- Purchase RPC `live_memory_ticket_watch_purchase_v1` uses the same IDs and
  expected revision with `p_record` instead of `p_payload`. It creates
  `record-${watchId}` via the existing scoped V3 CAS and links in the same DB
  transaction. Record metadata only: `media:[]`, no tombstone or help notes.
  For later photo edits use the existing archive workflow. Retrying the same
  mutation ID requires identical record JSON. Linking a genuinely existing
  secure account archive uses ordinary CAS with its same-owner active ID.
- Web keeps a scoping-fenced confirmed cache and local pending mutation before
  any RPC. Send/retry only removes pending after the exact receipt. Conflicts
  remain available locally until explicitly discarded; never rebase silently.
  Browser-only notes do not travel in RPCs, calendar exports, or sharing.
- The Web also retains a poster URL read from the public listing in an
  account-local browser sidecar keyed by watch ID and source URL. Only known
  HTTPS static image hosts are used; no automatic listing requests run when
  opening the watch page. Older apps can change a row's other fields without
  overwriting this browser's poster. A source change does not show the previous
  image. No poster is implied when a listing returns none or the link fails.
  Older watch entries can be edited and reread from the source if available;
  they are not migrated or overwritten in bulk.

### Cross-device poster rollout (separate from v1)

Keep v1 JSON and receipts fixed: installed clients reject additions to that
payload. An optional first-party artwork extension can use a separate
owner-and-watch-ID scoped relation, versioned independently of the watch
payload. Bind the artwork to the exact source observed in the same owner's
active watch item; do not serve it when the source changes or the row is
tombstoned. Limit writes to authenticated owner-checked CAS operations and
allowlisted public artwork references. Do not transport private notes or add
server URL fetching. Deploy the extension in staging with old/new App and Web
clients before enabling both new clients; a v1 write must leave the extension
intact. Fallback to the browser-local poster when the optional endpoint is not
deployed. This release requires no database migration.
- Rollout test: `node scripts/ticket-watch-account-tests.mjs`; run
  `scripts/ticket-watch-db-acceptance.mjs` in disposable PGlite as documented in
  its header. Do not point fixtures at a live Supabase project.
