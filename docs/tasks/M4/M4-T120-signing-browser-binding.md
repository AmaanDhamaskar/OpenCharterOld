# M4-T120 Specify the guest browser binding and signing request protections

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T120-signing-browser-binding |
| Base | milestone/M4 |
| Depends on | T13, T34, T35, T36, T42, T88, T98, T109, T112, T113, T118 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Resolve explicit guest redemption, challenge replacement, verification and recovery without returning any invitation or code to persistent browser storage.

## Scope

Documentation only in docs/signing-browser-requests.md and proposed decision 0074. Review existing web authentication, origin, CSRF, session, proxy and logout controls, T13, T34–36, T42, T88 and T98. No credential use, new runtime code, UI or live requests.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the T109 same-origin broker and T112 recovery model with T113 commit uncertainty. Specify the exact neutral /s and /v landing sequence, how signing and final-confirmation purposes are selected and constrained, fragment removal, inert scanner and prefetch behavior, and the first same-origin operation. Define purpose-bound CSRF, pre-verification browser state, verification and authenticated session cookies. Cover origin and host validation, TLS, scope, attributes, expiry, rotation, tab collisions, device change, logout, invalidation, no caching or telemetry and accessible generic failures.
- [ ] Bind every replay, issuance and replacement to the exact server-verified browser, principal, challenge, live decision, review, attempt and parent constraints. Account for the T13 one-way verifiers and lifecycle, T88 preflight and committed receipt recovery before and after the last failed attempt and after a lost cookie response. Do not treat an opaque selector as authority. Specify whether trusted state or a new scoped credential is needed, its format and custody, including storage and rotation. Keep the ingress and T42 limits independent.
- [ ] Trace normal signing and viewing, final confirmation, duplicate requests, stale-tab submissions, consumed or expired links, code resend and recovery after supersession. Document the future isolated browser, mailbox and race tests. Use official sources and verify local links.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep the landing inert and require a distinct browser binding for pre-verification actions.

- todo — Bind the browser sequence to the T109 broker and T112, T113 and T118 receipts and identifiers.

- in_progress — Specify the browser verification lifecycle for signed and viewer requests, including T112 recovery, lost responses and replacement codes under the same-origin broker.

- in_review — PR #541 at 785aed2. Hosted run 52358989056 passed. Independent review assigned. Check proposed ADR 0074 against T88, T98 and T109. Review issuance continuation and lost verification responses independently.

- changes_requested — Round 1 on PR #541. Specify continuation after a lost response, legacy denial, logout proofs and single broker dispatch.

- changes_requested — Fix 1 assigned at 785aed2. Document exact proof lifetimes and rotation including continuation loss, deny new work on legacy invitations, clarify logout and eliminate retries. Check Origin behavior against Fetch.

- in_review — PR #541 at 842788b. Hosted run 52366805572 passed. Independent review assigned. Round 2 covers retained continuation proofs, legacy work denial, logout, single dispatch and POST Origin protection.

- in_review — APPROVE. Hosted run 52366805572 passed. Round 2 approved. Exact continuation, legacy denial, logout and single dispatch specified. Browser and delivery qualification remain required.

- done — PR #541 squash-merged at 0f342e6. Round 2 approved. Exact continuation, legacy denial, logout and single dispatch specified. Browser and delivery qualification remain required.
