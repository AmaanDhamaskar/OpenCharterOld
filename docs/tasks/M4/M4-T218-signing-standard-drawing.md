# M4-T218 Prepare all confirmed fields for one standard signing candidate

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T218-signing-standard-drawing |
| Base | milestone/M4 |
| Depends on | T17, T79, T86, T116, T134, T145, T150, T188, T193 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Draw the complete set of authorized standard marks in reviewed field order, independent of the order in which directors signed.

## Scope

Internal TypeScript and synthetic tests in packages/signing/src/pdf/ and docs/signing-marks.md. Preserve browser compatibility of shared modules, single-signer preview behavior, Spleen notice obligations and sealed isolation. No new dependencies, public exports, deployment, grants, persistent data, signing authority, certificate use or release.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the actual T116 standard-signatures-committed result derived inside the job from independently supplied immutable review, commitment and committed history. Bind one authenticated T17 submission to each precise signature and assignment with the same tenant, envelope, revision, scope and consent linkage. Check against the complete T145 reopened standard set. Document which locked receipt joins, decryption, human decision and evidence checks the trusted caller must perform. Reject sealed and viewer paths. A stage alone grants no authority.
- [ ] Reuse T134, T150 and T188 to prepare the exact drawings for all authorized fields on every slot and page from the same cleared background. Preserve whole-plan ordinals, optional field semantics, exact placement and masks. Preflight aggregate allowances before allocation and supply the T193 writer with the complete geometry and counts for its own preflight. Retain one-use private custody, cancellation across waits and cleanup of every staged mask on failure or revocation.
- [ ] Test two signers with interleaved fields and different grant sets, both routing orders, missing, extra, duplicate or crossed submissions and receipts, changed grants and drafts, clearance denial, cumulative limits, cancellation and single use. Check against independent expected bytes and positions.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Join T116 and T17 for a complete standard drawing before freezing the PDF.

- in_progress — Use the independently verified standard receipt set and authenticated submissions for the complete T188 drawing. Test with two directors.

- in_review — PR #605 at 2aea6d7. Hosted run 52696599039 passed. Independent review assigned. Check the scope of the receipt and draft join, aggregate preflight and private ownership.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #605. Require exact authenticated field records and affirmative writer sizing before standard candidate mask allocation.

- changes_requested — Fix 1 assigned at 2aea6d7. Check each immutable draft against independently authenticated receipt evidence. Require affirmative preflight and cover omission, denial and same-scope value changes. Clarify history order.

- in_review — PR #605 at 293c5df. Hosted run 52703516817 passed. Independent review assigned. Check the authenticated field values and affirmative writer preflight.

- in_review — APPROVE. Round 2 on PR #605. Round 2 approved. The standard drawing opens the entered-fields payload with the signature evidence ID and requires affirmative sizing before allocation.

- done — PR #605 squash-merged at 7c74b3c. Round 2 approved. The standard drawing opens the entered-fields payload with the signature evidence ID and requires affirmative sizing before allocation.
