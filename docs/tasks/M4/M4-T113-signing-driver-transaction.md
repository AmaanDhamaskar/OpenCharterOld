# M4-T113 Require a confirmed PostgreSQL commit before returning signing results

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T113-signing-driver-transaction |
| Base | milestone/M4 |
| Depends on | T87, T88, T101 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Drive a bounded private signing transaction on a single qualified physical connection without exposing tentative data or retrying an ambiguous effect.

## Scope

Only private helpers and tests in apps/worker/src/signing/ and docs/signing-transaction.md. Use the T101 qualified driver and a bounded synthetic protocol transport. No real login, service activation, caller-supplied SQL, production credential, new dependency, network, migrations or external entry point.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Implement an internal transaction runner on a fresh checked connection with closed command choices and typed request and reply checks. Require a qualified startup and role profile as explicit prerequisites. Use Read Committed, bounded binary binds, no SQL interpolation, T87 diagnostic handling, cancellation and strict deadlines. Support the fixed T88 guest prepare and finish pair with only the bounded trusted local comparison step between its two commands. Keep prepare data private.
- [ ] Allow a result only after the real command tag and ReadyForQuery establish successful commit. Distinguish confirmed rollback or safe refusal from unknown commit. Roll back on rejection, malformed results, errors and cancellation before commit. Handle loss of acknowledgment and late events without returning any tentative output. Close the physical connection on every path. Require separate scoped receipt recovery before any retry after uncertainty.
- [ ] Run the real T101 driver with synthetic checks for successful transactions, malformed and extra replies, failed prepare and finish, canceled and interrupted comparisons, timeouts, notices, rollback tag, delayed or missing ReadyForQuery and disconnect before and after commit. Verify exact command ordering and no raw results, input, errors or secrets in diagnostics. Document remaining role, TLS, isolation and live database gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Exercise commit handling before connecting any deployed lane.

- in_progress — Implement a bounded private transaction on the pinned driver. Require a confirmed commit before returning any tentative result.

- in_review — PR #506 at 88a42a4. Hosted run 52212200961 passed. Independent review assigned. Check exact PostgreSQL completion and uncertain commit behavior on the synthetic guest command pair.

- changes_requested — Round 1 on PR #506. Round 1 requested changes to transport ownership, the finish dispatch deadline and teardown error containment.

- changes_requested — Fix 1 assigned at 88a42a4. Fix 1 assigned on PR #506. Address all three findings with isolated synthetic regression tests.

- in_review — PR #506 at e6edc9f. Hosted run 52216995147 passed. Independent review assigned. Recheck module-owned transports, deadlines and fixed transaction outcomes after teardown failures.

- changes_requested — Round 2 on PR #506. Round 2 requires starting the 500 ms timer at projection arrival and containing parser exceptions.

- changes_requested — Fix 2 assigned at e6edc9f. Fix both timing and redaction issues. Prove late readiness cannot restart the comparison window and parser errors preserve fixed outcomes.

- in_review — PR #506 at 28404c2. Hosted run 52221089624 passed. Independent review assigned. Review the 500 ms window from data row arrival and parser error containment before and after possible commit.

- in_review — APPROVE. Hosted run 52221089624 passed. Round 3 approved. Exact commit and idle readiness required. Late readiness and parser failures covered. Real transport and session gates remain.

- done — PR #506 squash-merged at 027a4d0. Round 3 approved. Exact commit and idle readiness required. Late readiness and parser failures covered. Real transport and session gates remain.
