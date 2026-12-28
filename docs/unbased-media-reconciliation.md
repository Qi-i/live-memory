# No-common-baseline image reconciliation

An image-only synchronization divergence is not evidence for replacing one
device by the other. Equal names, roles, displayed dimensions, edit times, or
URLs do not establish original-byte identity.

## Owner-authorized workflow

1. Open the synchronization inbox and expand one image conflict.
2. Use **核对图片原件（只读）**. The authenticated V3 runtime reads the single
   local record, single cloud row, and single baseline; both revisions and
   owner epoch must still match and the baseline must still be absent.
3. The strictly bounded original-byte proof compares all shared media by
   stable ID, role, editable metadata, and SHA-256. All exclusive originals
   also require actual bytes. Signed display URLs and arbitrary network
   images are not proof; local embedded images and correctly addressed
   immutable private originals are eligible. Deleted/duplicate/ambiguous
   media, differing record fields, conflicting metadata, and unverified
   originals fail closed. Nothing is uploaded or written in this step.
4. Only a successful proof offers **确认无损合并**. Its ephemeral token binds
   exact locally stored representation, server version, original SHA values,
   and owner epoch. The runtime recomputes the entire proof on that explicit
   action. It saves the prior local record, then either reuses a cloud
   superset or stages and CAS-commits a union. The union keeps both devices'
   exclusive original IDs and all known shared metadata. No common baseline
   is inserted until independent cloud/local readback succeeds.
5. If either view advances during the operation, do not overwrite the newer
   local record or blindly resubmit a remote CAS. A new review is required.
   All original conflicts are excluded from bulk cloud-side selection.

The merge does not access bearer tokens, a service role, or private record
inventories and never transmits hashes/bytes to unrelated origins. Temporary
proofs disappear on owner switch. An original which cannot be independently
verified is deliberately left unresolved.

## Regression

- `npm run test:unbased-media-proof` (included in `npm run check`)
- `node scripts/unbased-media-proof-browser.mjs`: real IndexedDB, SHA,
  private immutable media transport, synthetic storage/owner CAS, backup,
  stale cloud/local/owner and exact inline-byte CAS.
- `node scripts/unbased-media-ui-browser.mjs`: read-only preview, deliberate
  merge, visible receipt, excluded bulk choice, old-owner response refusal.

Browser tests use synthetic content; no production account or records are
accessed. For a locally installed Edge use the documented
`V3_BROWSER_EXECUTABLE` environment variable.
