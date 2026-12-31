# M4-T245 Protect one explicitly confirmed standard field set and its address evidence

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T245-signing-standard-submission |
| Base | milestone/M4 |
| Depends on | T07, T15, T17, T43, T44, T79, T116, T218, T231, T234, T238, T239 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7 |
| Security-sensitive | yes |

## Goal

Prepare the exact encrypted inputs for a standard signature transaction. Require a distinct human confirmation of the checked and displayed draft after committed electronic consent.

## Scope

Private TypeScript and tests in packages/signing/src/ and docs/signing-standard-submission.md. Reuse the real T17, T44, T15 and T07 helpers. Keep the browser and server boundaries separate. No public exports, activation, SQL, persistent data, account changes, provider calls, journal writes or signing effect.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind the live authenticated signer and assignment, reviewed contact, review, consent receipt and event, exact session, T231 journal and eligible stage. Verify the exact granted document and version set and independent current T238 and T239 display binding. Match one explicit confirmation to that same unchanged draft, not a generic ready flag. Reject viewers, sealed submissions, different assignments, changed reviews, stale progress, draft replacement, replay and cancellation. Document the independent worker authority, display and confirmation checks required.
- [ ] Validate the T17 submission and encrypt the exact frozen record as T218 entered-fields with the signature evidence ID. Separately seal T44 provenance including unavailable with T15 under T43's context and independent company key. Enforce bounds before processing, preserve original values and retain only necessary protected results. Reject any partial pair. Clear owned sensitive buffers on all paths. No plaintext or private data in diagnostics.
- [ ] Use genuine synthetic receipts, review and drafts with all field kinds and serial and parallel signing. Verify the exact T218 and T43 opening contexts, wrong key, crossed evidence or session, stale or missing consent, missing presentation or confirmation, altered fields, oversized input, address provenance and late abort. Explain what the atomic signature transaction must still check.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prepare the two independently encrypted records for one signature.

- in_progress — Prepare the exact protected T218 fields and T43 address pair after a distinct live signer confirmation. Require checked T238 previews and T239 display, including edit retirement and earliest expiry.

- in_review — PR #644 at c11c58b. Hosted run 52908064263 passed. Independent review assigned. Verify T238 and T239 readiness and expiry, exact live confirmation, T234 evidence and independent T218 and T43 encryption contexts.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #644. A T92 presentation can retire while the final T238 lease check runs.

- changes_requested — Fix 1 assigned at c11c58b. Revalidate T239 after the final lease read and guard both lifetimes through release of the protected pair. Cover independent presentation retirement and expiry.

- in_review — PR #644 at edb323b. Hosted run 52914484202 passed. Independent review assigned. Check independent T239 display and T238 lease retirement and expiry through release of the protected evidence pair.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #644. The earlier T92 deadline can elapse between the final display and lease time checks.

- changes_requested — Fix 2 assigned at edb323b. Use a common final monotonic sample for both deadlines after all live reads. Test expiration of only the earlier T92 deadline and retain both retirement controls.

- in_review — PR #644 at c2d9087. Hosted run 52920649851 passed. Independent review assigned. Verify both deadlines at the same final monotonic sample, T92 deadline equality and preservation of independent retirement checks.

- in_review — APPROVE. Round 3 on PR #644. Round 3 approved. One monotonic reading after both live checks enforces both display deadlines. Separate retirement and cancellation cases passed.

- done — PR #644 squash-merged at 3e45a2e. Round 3 approved. One monotonic reading after both live checks enforces both display deadlines. Separate retirement and cancellation cases passed.
