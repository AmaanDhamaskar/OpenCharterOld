# M4-T239 Require current page display before enabling signature confirmation

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T239-signing-draft-display |
| Base | milestone/M4 |
| Depends on | T17, T86, T92, T120, T203, T238 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-5, SIG-7 |
| Security-sensitive | yes |

## Goal

Keep a private guest display record for the checked draft and every authorized page until the guest acts or the display becomes stale.

## Scope

Private browser-compatible TypeScript and tests under packages/signing/src/ and docs/signing-browser-isolation.md. Use T92 display messages and T238 evidence. No public exports, activation, frame deployment, release of PDF bytes, invocation of signing, network calls, SQL or dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind the exact accepted job, current session, reviewed authorized slots, pages, versions, release references, draft and checked result set to the display record. Allow one outstanding T92 present request with a distinct increasing view ID and a strict deadline. Require an authenticated presented acknowledgement matching page and independent checked pixel digest while the correct review pane and values are visible. Match new presentations to the original evidence as well.
- [ ] Require exact coverage of all authorized pages of the same checked draft before marking the display ready. Expose a bounded private readiness check only. Preserve independent current authority, committed consent and separate trusted human signature confirmation. Recheck at use. Clear the state on an edit, new job, authority loss, replacement, visibility loss, deadline, cancellation or teardown. Prevent late replies from restoring old eligibility. Keep private data outside storage and diagnostics.
- [ ] Test actual T238 checked facts with synthetic acknowledgements and clocks. Include missing pages, crossed or delayed replies, wrong digest, inaccessible values, edited and restored fields, stale releases, hidden panes, replay and teardown. Document the parent and frame responsibilities and the real display evidence still required before activation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep display readiness separate from electronic consent and final human confirmation.

- in_progress — Use T238 draft and checked page evidence in a browser-safe private readiness check with independent T92 acknowledgements. Preserve separate consent and final confirmation.

- in_review — PR #638 at d4d59aa. Hosted run 52877763574 passed. Independent review assigned. Check exact job and release binding, page acknowledgements, current accessible values and retirement under T92 and T238.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #638. Accepted jobs need independently verified session, review and draft identity. Add the earlier release deadline case.

- changes_requested — Fix 1 assigned at d4d59aa. Bind the verified T92 job to the T238 lease even when slots match. Test earlier receipt expiry and document the browser clock and authentication boundary.

- in_review — PR #638 at c329d75. Hosted run 52883963607 passed. Independent review assigned. Verify crossed T92 jobs and early readback release expiry for active and pending displays.

- in_review — APPROVE. Round 2 on PR #638. Round 2 approved. Session, review, assignment and draft must match the display job and live checked lease. Earlier release expiry retires readiness.

- done — PR #638 squash-merged at fa1858a. Round 2 approved. Session, review, assignment and draft must match the display job and live checked lease. Earlier release expiry retires readiness.
