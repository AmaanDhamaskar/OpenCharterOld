# M4-T221 Verify guest logout across the original browser and database exchange

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T221-signing-logout-integration |
| Base | milestone/M4 |
| Depends on | T166, T177, T185, T192, T199, T205, T207, T208, T215, T216 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Prove that the original guest exchange can revoke just its own pending or verified flow while another guest in the same company continues.

## Scope

Synthetic integration tests under scripts/db/, supabase/tests/isolated/ and the private isolated signing test harness plus docs/signing-browser-requests.md. Use the T199 network-free disposable PostgreSQL fixture, the actual migration set and the checked worker code. No runtime grants, real connections, outbound mail, credentials in logs or changes to production behavior.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Exercise both initial families and all three logout stages including a rotated code-entry proof and a verified session after a retry. Drive T166 or T192 through T208 or T216 with real T155 or T189 credentials. Require committed T207 or T215 revocation on just the selected flow before emitting the two scoped cookie expirations.
- [ ] Include two simultaneous verified sessions in one company. Observe the second session still usable through its own T206 and T189 checks after the first logout commits. Check pending retirement and dispatch fencing independently. Preserve existing receipts, journals, attempts and charges.
- [ ] Test crossed or superseded proofs, rollback, uncertain commit and replay. Check T205 generic exit and no cookie changes on unconfirmed results. Protect volatile secrets and fix diagnostics as in T199. Record any remaining deployment and browser qualifications.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Exercise the committed T207 and T215 exits including the independent same-company session control requested in T207.

- in_progress — Exercise all guest logout stages and demonstrate same-company isolation across actual committed transactions on disposable PostgreSQL.

- in_review — PR #626 at 8b58586. Hosted run 52824983862 passed. Independent review assigned. Check the committed logout across all three stages for signers and viewers with independent same-company sessions.

- in_review — APPROVE. Round 1 on PR #626. Round 1 approved. Confirmed independent same-company session access after scoped revocation for both guest families on disposable PostgreSQL and intercepted browser exit on reply loss.

- done — PR #626 squash-merged at 4ec55e2. Round 1 approved. Confirmed independent same-company session access after scoped revocation for both guest families on disposable PostgreSQL and intercepted browser exit on reply loss.
