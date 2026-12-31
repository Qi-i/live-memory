# Owner-executed concert repair queue v1

This candidate adds a one-shot private manifest delivery queue. It does not add or change any archive writer, owner bridge, trigger, RLS policy on existing archive tables, or credential. Every actual archive mutation still uses the browser's genuine authenticated secure-account CAS. A management operator stages only the finite manifest that the user explicitly approved; stage is not authority to modify business records.

## Management-only staging (after release approval)

Use a new UUID, owner ID independently identified from the authenticated account, exact SHA-256 of UTF-8 JSON bytes, byte count, and count of canonical 262144-byte chunks (except last). Limit 48 MiB / 192 chunks. One outstanding task per owner. Record the user approval reference; expiry no more than 24 hours.

```sql
insert into live_memory_private.concert_repair_tasks
(id,owner_id,sha256,byte_count,chunk_count,approval_ref,expires_at)
values (:job_uuid,:verified_owner_uuid,:whole_file_sha256,:bytes,:chunks,:approval_ref,now()+interval '12 hours');
-- Repeat for parts 0 through chunks-1; transport only through authorized management connection:
insert into live_memory_private.concert_repair_chunks(task_id,part,body)
values (:job_uuid,:part,decode(:base64,'base64'));
select live_memory_private.seal_concert_repair(:job_uuid);
```

Seal in a single transaction verifies the exact complete payload digest, sizes and schema, each media digest, owner-scoped existing record identity, and pins per-record current CAS revisions. It never writes archive rows. No raw personal assets, owner identifiers or approval refs belong in git. Do not stage another manifest without explicit user authorization.

The existing authenticated Web sync checks the queue after ordinary reconciliation. It claims a single 15-minute bounded lease with an expected owner, downloads only that exact private task (bounded 256 KiB parts), checks the UTF-8 SHA and actual image bytes via existing parser, filters staged revisions, and uses the ordinary preview/apply CAS logic. Concurrent tabs get no second lease; scope, expiry, expected revision and actual content protect in-flight edits. On lost reply, server readback determines completion from actual desired date/title/immutable media hashes, not a client-reported success count. At most three attempts, two-minute backoff; real revision differences become attention. Completed/attention/expired tasks delete private image payload chunks while preserving status audit. Expired tasks never run. For owners who do not reopen the app, schedule one management-only `select live_memory_private.purge_expired_concert_repairs();` at the known manifest expiry to mark expired tasks and delete their payload chunks (no archive access). Review management-only status:

```sql
select id,state,sha256,byte_count,done_count,conflict_count,pending_count,attempts,sealed_at,finished_at
from live_memory_private.concert_repair_tasks where id=:job_uuid and owner_id=:verified_owner_uuid;
```

Do not enable the historic device-session bridge, impersonate application Auth, bypass the secure CAS trigger, or use control of a database to mutate these records. Additive deployment: migration first, candidate Web frontend second, staging of the separately authorized data after production verification. If no actual normal authenticated session runs the queue, status remains pending, not an assertion of successful archive mutation.
