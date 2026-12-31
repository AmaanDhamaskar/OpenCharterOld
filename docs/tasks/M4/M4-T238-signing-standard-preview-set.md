# M4-T238 Check all granted marked previews for one current signer draft

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T238-signing-standard-preview-set |
| Base | milestone/M4 |
| Depends on | T17, T79, T86, T116, T145, T150, T188, T193, T202, T203, T231 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7 |
| Security-sensitive | yes |

## Goal

Prepare a complete checked standard preview for the current eligible signer's own draft and exact granted pages before enabling display.

## Scope

Private internal TypeScript, fixtures and tests under packages/signing/src/pdf/ and docs/signing-marks.md. Reuse T193, T202 and T203 with T145. No public exports, activation, network, storage, browser, release, signature, new dependencies or changes to the T232 qualification.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require a single live signer session, authenticated T79 standard signing review and matching T231 checkpoint and eligible assignment. Resolve only that assignment's ordered grants from the checked projection. Bind each selected slot and normalized artifact to its own independently authenticated committed release reference. Bind a fresh version of a single complete T17 draft to its own assignment, fields and exact review. Reject viewers, other people's data and unsupported scopes.
- [ ] Use the real T193 preview writer, T202 independent reader and T203 pixel comparison for every granted slot with the same draft version, authority and qualified runtime. Verify complete page coverage, including pages without marks. Account for cumulative T29, T88 and T203 budgets and every repeated clearance. Discard all partial results on error. Return only revocable private display inputs and checked facts after full success. Recheck cancellation, deadline, runtime, owner and current version through waits and handoff. Retire on any edit, including an edit back to an old value.
- [ ] Test a two-director multi-document review, all field kinds, independent synthetic renderer observations, partial grants, crossing drafts, stale journal and releases, wrong slot or assignment, changed pixels, blank pages, budget exhaustion and cancellation while waiting. Document the live service checks, renderer qualification, actual display and separate electronic consent and signature gates. Retain Spleen and writer notices.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind the complete authorized standard preview set to a single signer and draft version.

- in_progress — Verify every granted page of one eligible signer's draft using the current T231 checkpoint and T193, T202 and T203 jobs.

- in_review — PR #632 at b231fc1. Hosted run 52848445328 passed. Independent review assigned. Check the complete signer preview, cumulative work limits, release bindings, draft replacement and revocation.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #632. Draft provenance, release freshness, bounded retirement and shared process limits need corrections.

- changes_requested — Fix 1 assigned at b231fc1. Bind drafts to authenticated T79, require independent single-use authorization, bound stalled work and share one reservation with T223. Clear retained display bytes and cover all cases.

- in_review — PR #632 at e0d6302. Hosted run 52857061182 passed. Independent review assigned. Verify authenticated geometry, independent single-use receipts, cancellation and shared resource limits.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #632. A stalled resource adapter can strand the shared preview and finalization reservation past cancellation.

- changes_requested — Fix 2 assigned at e0d6302. Bound resource shutdown and require confirmation of cleanup before reuse. Test that confirmed retirement admits a new set despite a pending adapter promise, without overlapping live resources.

- in_review — PR #632 at 651bde2. Hosted run 52863937651 passed. Independent review assigned. Check trusted cleanup confirmation and shared reservation after a stalled adapter. Invitation lease timeout passed on rerun.

- in_review — APPROVE. Round 3 on PR #632. Round 3 approved. Checked signer previews require one-use releases and keep their reservation until resource drain or confirmed cleanup.

- done — PR #632 squash-merged at 7c69d24. Round 3 approved. Checked signer previews require one-use releases and keep their reservation until resource drain or confirmed cleanup.
