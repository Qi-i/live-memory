# Ratio-driven layout and cross-project engineering

Reference: [PhoLo](https://kannmu.top/tools/pholo/#tool-notes), its publicly served layout worker and user guide. Qi's engine is an independent implementation using ordered binary slicing, affine gap geometry, deterministic bounded randomized search and weighted size/shape scoring.

## Implementation
- `src/lib/ratioTiling.mjs`: pure geometry kernel; no images, browser state, cloud credentials or UI imports.
- `src/lib/ratioTiling.worker.ts`: cancellable wall/magazine search; stale responses are not accepted.
- `src/shareStudio.tsx`: decoded original dimensions, adaptive content envelope, custom canvas, same preview and PNG geometry; optional details overlay.
- Timeline and city poster fields reuse the solver inside their domain-specific grouping. Ticket cards retain their readable text-driven layout.
- Zero-gap automatic layout has full rectangular coverage by construction. Fixed canvases preserve aspect and may have intentional borders. A canvas header/footer is separate from the image envelope.
- The same kernel is independently integrated in Submission Hub's scientific figure composer; Android uses a Dart isolate implementation and equivalent geometry invariants.

## Evidence
[Run 46494606673](https://github.com/Qi-i/live-memory/actions/runs/46494606673): 180 deterministic geometry cases, source contracts, production typecheck/build, and browser test of actual ShareStudio with synthetic mixed-ratio images, zero-gap coverage, custom 1333×901 PNG output and mobile viewport. No production credentials or data. The full legacy visual audit and physical-device Flutter tests were not run in this job.
 
## Broader engineering practice
Use constraint-first candidate search where the task has multiple feasible layouts. Do not apply it to content requiring equal widths or a prescribed reading order without domain constraints. For UI collections, compare justified rows, masonry, virtualization, semantic grouping and measured breakpoints; for media pipelines compare decoding concurrency, scoped content-addressed keys and bounded memory; for cloud/native sync compare explicit idempotency, optimistic concurrency, leases, atomic receipts and transactional outbox. Select using evidence, preserve user data and identity, verify with synthetic fixtures before any production integration.

[Portfolio-level guidance](https://github.com/Qi-i/Qi-Ledger/blob/fix/beta-ai-draft-receipts-20261201/docs/constraint-driven-development.md).

## 2026-12-01: bounded image work and editing verification
- Production decode cache retains at most 48 completed decoded images and 24 million pixels; at most four decode operations are active. Measured dimensions are separately cached (2048 entries). Account epochs invalidate both; original CacheStorage files are untouched. The budget is a bound on retained decoded images, not a claim that all browser/GPU or compressed-blob memory is bounded.
- Share preparation now measures once instead of warming all decoded images and then reading every image again. Export preflight is serial to avoid unbounded allocations.
- [Verification 46632557975](https://github.com/Qi-i/live-memory/actions/runs/46632557975): synthetic original-byte integrity, scope isolation, legacy recovery, decode concurrency/eviction, 180 geometry cases, 29 editing replays, source contracts, TypeScript and Vite production build all passed. Browser reached and passed the two-click poster exchange and geometry checks; then failed because the test label matched both a status output and the slider. The test now selects the slider by its role; no second Actions run was triggered, so weight interaction and downstream export on this exact head remain unverified.

## Incremental synchronization, cache lifecycle and viewport windowing
- Shared Web virtual-row module uses stable block identities, measured placeholder heights, viewport mounting/unmounting, focused-block pinning and a full-list accessibility fallback. Full corpus stays available to application search. Variable-height viewport behavior was verified with 1000 synthetic rows in Live Memory (12 initially mounted). Do not describe bounded server pagination as virtualization.
- Shared source files are identical across these two Web projects; no new package dependency. Incremental protocols must preserve identity, revision evidence, complete inventory boundaries and last acknowledged state.
- [Initial verification 46704732281](https://github.com/Qi-i/live-memory/actions/runs/46704732281): targeted architecture tests passed; build stopped on duplicate JSX key in shared component. [Recheck 46705130587](https://github.com/Qi-i/live-memory/actions/runs/46705130587): production build passed, plus 1000-row real browser scrolling/focus/restore tests. Temporary read-only workflow retired; no deployment, production data or secrets used.

## Signed-media renewal and cache boundaries

Private signed-link entries are isolated by the configured cloud client and account epoch, expire independently and use an LRU of 2048 entries per active client. Existing URLs must identify the same project, bucket and object. Renewal signs at most 200 objects per request and keeps a request-local result independent of the LRU. An incomplete signing response is an explicit failure, not an archive-wide success. Local inline originals are preserved.

The controller applies renewal to unchanged media identities only, retaining concurrent title/metadata edits, new records, deletions, tombstones and revision fields. Link renewal no longer rewrites the persistent archive. Old links in durable records are renewed when needed; original cached bytes remain the offline authority. Account/connection changes and replaced refresh tokens fence late responses. The broader V2 full-record sync write path and original object-URL lifetime remain separate review items.

Isolated Node 22: five tests passed, including a mock of the actual renewal implementation signing 2501 objects in 13 batches under a three-entry cache, partial reply rejection and account epoch changes. Tested lifecycle helper matches the remote Git blob; renewal source extraction fingerprint matches the branch. Full Vite build, integrated React/browser regression, real Supabase signing, and device/network acceptance remain pending. No production release or data mutation.
