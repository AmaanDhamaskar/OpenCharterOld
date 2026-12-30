# M4-T219 Freeze a standard candidate with all confirmed marks

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T219-signing-standard-candidate |
| Base | milestone/M4 |
| Depends on | T29, T40, T54, T86, T193, T218 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Make one private seal-ready PDF from a checked unmarked standard slot and the complete approved drawings.

## Scope

Internal TypeScript and synthetic tests in packages/signing/src/pdf/ and docs/signing-marks.md. Preserve browser compatibility of shared modules, single-signer preview behavior, Spleen notice obligations and sealed isolation. No new dependencies, public exports, deployment, grants, persistent data, signing authority, certificate use or release.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Reuse T193 and T218 under one privately owned job. Select only the exact reviewed slot, preserve every original normalized page and background, and add all approved marks exactly once. Preserve T188 clearance and invalidation. Never take previously marked PDF bytes, arbitrary commands or masks as inputs.
- [ ] Include T54 reservation, ByteRange layout, object and serialization overhead in the pre-allocation checks under remaining slot and set budgets. Freeze with the pinned writer, validate through T40, and make the immutable candidate and coverage available only in a one-use, revocable handoff for independent readback. No issuance. Document remaining whole-set, pixel, authority and publication gates.
- [ ] Exercise a complete synthetic two-director candidate with interleaved marks, multiple documents, fractional page sizes and empty pages. Independently inspect each mark, preserved background, blank token and exact digest. Cover missing, stale and crossed inputs, duplicate use, cancellation, budget denial and abandoned writer cleanup.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use the complete T218 projection for the standard T54 reservation.

- in_progress — Freeze a T54 candidate from the T218 approved drawing with all confirmed fields. Preflight all artifact and working-byte limits.

- in_review — PR #608 at cd2365d. Hosted run 52711497998 passed. Independent review assigned. Verify the exact blank reservation and T40 coverage, working memory and cancellation through handoff.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #608. The first layout may retain another whole PDF through coverage hashing.

- changes_requested — Fix 1 assigned at cd2365d. Account for the full retained working set including the first reader. Test exact fit and one byte short before candidate allocation.

- in_review — PR #608 at e9bf08b. Hosted run 52717679704 passed. Independent review assigned. Recheck the full retained working set and exact boundary tests.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #608. Native whole-file and covered-byte digest inputs can overlap at the promise continuation.

- changes_requested — Fix 2 assigned at e9bf08b. Conservatively bound all retained buffers across both digests and Blob creation. Verify the exact working limit and a one-byte deficit with a larger candidate.

- in_review — PR #608 at 4d863dc. Hosted run 52724803927 passed. Independent review assigned. Check overlapping digest inputs and the exact seven-buffer working limit before authoring.

- in_review — APPROVE. Round 3 on PR #608. Round 3 approved. All confirmed marks, the blank reservation and the seven-buffer working limit passed independent checks.

- done — PR #608 squash-merged at fa8c4ec. Round 3 approved. All confirmed marks, the blank reservation and the seven-buffer working limit passed independent checks.
