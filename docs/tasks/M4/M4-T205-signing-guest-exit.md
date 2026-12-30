# M4-T205 End the initiating guest flow from the code and verified screens

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T205-signing-guest-exit |
| Base | milestone/M4 |
| Depends on | T120, T154, T166, T168, T181, T189, T190, T191, T192 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Provide an accessible explicit exit using the exact current guest logout request. Give the user a safe local exit even if server confirmation is lost.

## Scope

Extend packages/signing/src/guest-shell/, intercepted synthetic HTTPS tests in apps/web/e2e/ and docs/signing-guest-shell.md. Follow docs/DESIGN.md. Keep the shell isolated. No service routes, persistent storage, protected content, browser access to cookies or production traffic.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Offer a clearly labeled exit at code entry, after retry rotation and after successful verification, for both families. On a fresh trusted action send at most one T166 or T192 logout POST using only the current stage's tab and logout proofs and exact compact body. Use the T120 transport. Never select another stage or retry on failure. Preserve the start and lost-reply paths.
- [ ] On exit immediately disable further commands, clear the code, retire local credentials and cancel other work. Bound the in-flight request by the live local deadline and request timeout. Use one generic local exit message with focus management for every result including a lost response. Never claim server revocation. Prevent late results, navigation, history or another tab from restoring sensitive state. Server confirmation and cookie expiry belong to the broker.
- [ ] Exercise keyboard, touch, stale actions, overlapping clicks, rotated proofs, separate tabs, exact request bytes, timeout, abort, failed and confirmed responses and lifecycle teardown in intercepted HTTPS tests. Keep production no-store and all existing history checks. Use data-free assertions and no captures. Document remaining service and mailbox integration.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Provide explicit local exit on each stable post-redemption screen.

- in_progress — Provide an explicit guest exit for the current code-entry or verified stage and clear local state even after a lost reply.

- in_review — PR #601 at bc6f2cf. Hosted run 52681672185 passed. Independent review assigned. Check explicit exit, keyboard focus after verification, proof scope and immediate teardown on lost reply.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #601. Missing trusted overlapping pointer test during a held exit request.

- changes_requested — Fix 1 assigned at bc6f2cf. Exercise two trusted clicks on Exit during a held reply and document the intercepted history fixtures for guest exit.

- in_review — PR #601 at e6e151e. Hosted run 52688531487 passed. Independent review assigned. Check double activation with a held logout and persisted history after exit.

- in_review — APPROVE. Round 2 on PR #601. Round 2 approved. One logout on overlapping clicks and neutral landing on history return. Server revocation and confirmed cookie expiry remain separate.

- done — PR #601 squash-merged at 74d0800. Round 2 approved. One logout on overlapping clicks and neutral landing on history return. Server revocation and confirmed cookie expiry remain separate.
