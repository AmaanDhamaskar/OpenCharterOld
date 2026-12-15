# M2-T115 Deny inactive Auth accounts on Equity reads and holder checks

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T115-active-equity-sessions |
| Base | milestone/M2 |
| Depends on | T81, T83, T88, T96, T108 |
| Requirements | EQ-1, EQ-9, EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

A signed session can outlive an account ban or soft deletion. Require current active Auth status in addition to the existing Equity session predicate, direct RLS and holder mapping and replay checks.

## Scope

One new migration after T108, focused rollback-only policy and function tests and docs/equity-active-sessions.md. Preserve existing signatures and RLS, role and company restrictions. No applied migration edits, production data changes, unrelated permission changes or UI.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Check live Auth user state before allowing direct OCF reads, T88 authenticated Equity calls, holder mapping reads, holder replay and holder audit reads. Deny active bans, soft deletion, missing users and anonymous accounts under otherwise valid grants, including legacy claims. Preserve existing email verification requirements, verified holder-only access without broad scope, and authorized revocation of a disabled recipient’s mapping. Keep any new definer helper narrowly scoped with fixed search path and minimal privileges.
- [ ] Test present and expired bans, soft deletion and restoration, anonymous and malformed claims, swapped company, and current verified sessions with real database roles and unchanged grants. Confirm every exposed read uses the correct authority. Keep existing role and concurrency suites green. T116 covers the authorization at the point of mutation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T108 review exposed that T83 checks the token flag alone and T96 checks confirmation and anonymous status. A still-valid token can outlive an account status change.

- in_progress — Sole migration executor assigned active Auth checks on Equity reads and holder access after T108. Preserve independent document and ledger authority.

- in_review — PR #193 at f3abf2c. Hosted run 49499645713 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49499645713 passed. Verified active Auth records for ledger and holder reads, legacy sessions and disabled recipient revocation. T116 covers write locks.

- done — PR #193 squash-merged at 9f550b7. Verified active Auth records for ledger and holder reads, legacy sessions and disabled recipient revocation. T116 covers write locks.
