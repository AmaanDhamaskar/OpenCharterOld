# M4-T123 Verify the signing database session before private binds

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T123-signing-session-profile |
| Base | milestone/M4 |
| Depends on | T87, T88, T101, T109, T113 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-6, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Reject a connection that lacks the required PostgreSQL session protections before private command input is bound.

## Scope

Private driver helpers and tests under apps/worker/src/signing/, read-only profile SQL if needed under scripts/db/signing/ and docs/signing-session-profile.md. Follow T113 and the T88 physical transaction profile. No deployed connection, credential, new dependency, activation, role changes or accepting command.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Implement fixed preflight queries and closed result validation for the qualified primary. Require the same physical backend, expected database and exact login and role, writable primary, PostgreSQL version, isolation, RLS, durability, bounded deadlines and all T87 observable diagnostics. Check again where transaction-scoped settings could differ. No request bytes or user-selected SQL in probes. Handle settings that a least-privileged role cannot read without silently assuming they pass or giving the caller broader rights.
- [ ] Require explicit external evidence for transport verification, ACLs, installed build, diagnostic sinks and other properties the connection cannot establish. Pin it to the expected target and workload and document its source, invalidation and remaining deployment gates. Enforce the result before the first private command on the T113 path. Retain the synthetic testing boundary without a production bypass.
- [ ] Use the real pinned driver with synthetic protocol tests for success, every missing or changed setting, malformed or extra rows, stale profile, wrong backend, cancellation, timeout, notice and disconnect. Verify query order, destruction on failure, absence of any private bind before admission and fixed diagnostics. Document an isolated live qualification plan.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Gate private binds on the T88 physical session profile.

- in_progress — Check the primary session profile with the pinned driver before the first private bind. Keep live connections disabled.

- in_review — PR #553 at 764917d. Hosted run 52408787366 passed. Independent review assigned. Round 1 checks session qualification and the synthetic T113 private bind boundary.

- changes_requested — Round 1 on PR #553. Handle normal PostgreSQL startup, verify strict-parameter diagnostics, validate complete profile frames and use Zod.

- changes_requested — Fix 1 assigned at 764917d. Resolve the four admission findings at the T113 synthetic boundary before any private bind. Keep the live lane disabled.

- in_review — PR #553 at 034f873. Hosted run 52414893465 passed. Independent review assigned. Round 2 checks startup, strict-parameter printing, the complete profile row and schema validation.

- changes_requested — Round 2 on PR #553. Require complete RowDescription framing in both admission probes.

- changes_requested — Fix 2 assigned at 034f873. Check the exact single-column description and all fixed profile reply frames. Test fragmentation and malformed replies before any private bind.

- in_review — PR #553 at fe631cb. Hosted run 52420894427 passed. Independent review assigned. Round 3 checks all four PostgreSQL profile packets and fragmented responses.

- in_review — APPROVE. Hosted run 52420894427 passed. Round 3 approved. Synthetic private binds require complete response validation on the same qualified backend.

- done — PR #553 squash-merged at 7b77390. Round 3 approved. Synthetic private binds require complete response validation on the same qualified backend.
