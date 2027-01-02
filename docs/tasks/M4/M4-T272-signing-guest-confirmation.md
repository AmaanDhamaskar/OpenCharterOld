# M4-T272 Show checked marked pages and require a separate signature action in the guest shell

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T272-signing-guest-confirmation |
| Base | milestone/M4 |
| Depends on | T92, T120, T239, T243, T248, T256, T268, T269, T270, T271 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7 |
| Security-sensitive | yes |

## Goal

Let a verified standard signer inspect and deliberately confirm one checked draft from the initiating guest screen.

## Scope

Private guest-shell modules in packages/signing/src/, directly related tests there and under apps/web/e2e/ and docs/signing-guest-shell.md. No SQL, new public routes, deployment, sealed plaintext, production credential use or unaudited delivery.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require deliberate preview submission using T268 and T269. Show every authorized marked page and accessible values under T270. Keep confirmation disabled until the current complete set has been presented. Recheck presentation on the separate signature action. Send the T271 request at most once. Never infer consent or signature from loading, field entry or page display.
- [ ] Retire all proofs, displayed data, jobs and pending actions on edit, replacement, expiry, visibility loss, navigation, history restore or logout. Restoring an old value cannot revive an earlier draft. Keep private material out of captures, storage, logs and URLs. Preserve the guest CSP and worker expiry model. Handle lost replies without automatic retry.
- [ ] Exercise the desktop and mobile journey over intercepted synthetic HTTPS including keyboard, touch, reduced motion, incomplete and stale display, crossed page, lost response and confirmed acknowledgement. Document simulated services and any remaining pre-deployment checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Finish the standard guest interaction from assigned fields through separate confirmation.

- in_progress — Connect the guest editor to the checked display and separate T271 signature action. Prove desktop, touch, keyboard, lifecycle retirement and lost-response behavior.

- in_review — PR #674 at 8ee7b94. Hosted run 53204314432 passed. Independent review assigned. Review deliberate confirmation, complete marked pages, accessible values and retirement under the trusted parent contract.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #674. An optional failed download blocks review. Editing a checked field interrupts typing.

- changes_requested — Fix 1 assigned at 8ee7b94. Recompute review availability after a failed download and keep focus in the edited field on retirement. Add browser regressions for both.

- in_review — PR #674 at 2eb9672. Hosted run 53211368128 passed. Independent review assigned. Round 2 checks editing focus and retained ability to review after a failed optional download.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #674. Fixed columns leave insufficient space for enlarged checked-page labels on compact screens.

- changes_requested — Fix 2 assigned at 2eb9672. Stack controls as needed. Exercise navigation with 200% text at 320 px and check labels fit inside the controls and touch actions still work.

- in_review — PR #674 at 91122e2. Hosted run 53219843925 passed. Independent review assigned. Round 3 covers responsive navigation and label bounds at 320 px and 200% text.

- in_review — APPROVE. Round 3 on PR #674. Round 3 approved. Separate signature action with complete page presentation. Keyboard, touch and 320 px at 200% text verified. Production renderer and authenticated transport still require qualification.

- done — PR #674 squash-merged at 6d69a39. Round 3 approved. Separate signature action with complete page presentation. Keyboard, touch and 320 px at 200% text verified. Production renderer and authenticated transport still require qualification.
