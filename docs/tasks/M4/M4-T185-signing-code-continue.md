# M4-T185 Recover the current code-entry step for the original tab

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T185-signing-code-continue |
| Base | milestone/M4 |
| Depends on | T13, T88, T113, T120, T155, T166, T176, T181, T183, T184 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Connect the explicit T181 redemption recovery to T183 and T184 using the original retained proof and fresh private worker evidence.

## Scope

Internal modules and tests under packages/signing/src/guest-redemption/ and docs/signing-code-continuation.md. Use narrowly typed T183 and T184 adapter calls. No live connections, new browser endpoints, grants, mail, code comparison, public API or deployment.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept only the closed T166 continue command for a lost initial redemption. Authenticate the exact T155 retained source, cookie and tab against the independent flow state before any rotation. Repeat against the exact T183 locked projection and current generation, trusted time, key versions, live authorities and original authenticated capability. Require a committed issuance and the T120 increasing sequence. Reject resend sources at this initial boundary.
- [ ] Use T155 issueCodeEntry on the same challenge, T184 database stamps and exact correlation. Require submission and confirmed T113 commit on the same connection before returning only the fresh code-entry tab projection with T176 privacy and no cookie. Enforce the earliest active deadline at each step including while waiting and clear all transient inputs. No raw values in assertions, diagnostics or errors.
- [ ] Test signer and viewer with real T155 and T166 inputs, a lost original and lost first continuation, stale replies and sequence, cancellation, rolled-back or uncertain commits, changed authority or projection and successor retirement. Verify no new challenge, meter charge, delivery, cookie or protected access. Document PostgreSQL and browser integration checks still needed.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use the retained proof to recover a confirmed entry bundle without sending a second code.

- in_progress — Use T184 and the original retained proof to recover the current code-entry step only after confirmed commit.

- in_review — PR #591 at 168a44e. Hosted run 52632396153 passed. Independent review assigned. Check the original tab, monotonic sequence and exact T184 rotation on the confirmed connection.

- in_review — APPROVE. Round 1 on PR #591. Round 1 approved. Original tab recovery rotates code-entry proofs on a confirmed transaction. T204 covers PostgreSQL integration.

- done — PR #591 squash-merged at 77d20d0. Round 1 approved. Original tab recovery rotates code-entry proofs on a confirmed transaction. T204 covers PostgreSQL integration.
