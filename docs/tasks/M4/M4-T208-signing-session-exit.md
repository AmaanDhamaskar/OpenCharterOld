# M4-T208 Confirm the exact guest logout before expiring cookies

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T208-signing-session-exit |
| Base | milestone/M4 |
| Depends on | T13, T113, T120, T166, T189, T190, T192, T205, T206, T207 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Connect the T192 session-logout handoff to the worker proof check and the committed T207 result for the original exchange.

## Scope

Private Node modules and tests under packages/signing/src/guest-browser/ and packages/signing/src/guest-verification/ plus docs/signing-browser-requests.md. Use the real T189 proof helpers and a narrow synthetic transaction adapter. No live listeners, public exports, deployment, new dependencies, migrations or pending logout.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Resolve the exact current session independently of the handoff, reauthenticate T13 and T189 on the T206 locked state and finish T207 on the same checked transaction. Preserve T113 commit evidence and T190 bounded original response custody through all waits. Do not reissue credentials or open a protected view.
- [ ] Only after confirmed commit on the original connection expire both T120 cookies for this flow with their precise attributes and zero lifetime. Use private no-store, no-referrer and the existing restrictive response headers. Give every unconfirmed path the generic fixed failure with no cookie. End custody on all paths without exposing private inputs.
- [ ] Test real synthetic proofs and T192 admission for both families with exact cookie fields and no unrelated cookie changes. Include malformed or stale proofs, changed scope, cancellation, deadline, rollback, lost commit, duplicate and crossed responses. Document the real database and browser qualification still needed.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind the verified logout response to the committed session change.

- in_progress — Join T192 and T189 to T206 and T207 on one confirmed worker transaction. Clear only the initiating flow cookies.

- in_review — PR #610 at f138c5d. Hosted run 52729170052 passed. Independent review assigned. Check the exact proof and transaction binding, expiry, uncertain commit and flow-specific cookies.

- in_review — APPROVE. Round 1 on PR #610. Round 1 approved. Expire this flow’s two cookies after confirmed revocation. T221 covers the database exchange. HTTPS qualification remains open.

- done — PR #610 squash-merged at 1e013fa. Round 1 approved. Expire this flow’s two cookies after confirmed revocation. T221 covers the database exchange. HTTPS qualification remains open.
