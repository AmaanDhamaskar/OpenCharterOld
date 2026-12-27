# M4-T42 Share challenge issuance and failure limits across replacements

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T42-guest-limits |
| Base | milestone/M4 |
| Depends on | T34, T35, T36 |
| Requirements | SIG-2, SIG-5, SIG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Prevent a resend, a fresh invitation or a new candidate attempt from silently resetting the verification budget for the same reviewed assignment.

## Scope

One additive migration in supabase/migrations, rollback-only supabase/tests, docs/signing-guest-storage.md and proposed decision 0042. Use T34 through T36 and ADR 0034. Private owner-only storage and metering operation. No browser, service-role grant, email delivery, public RPC, live authorization or credentials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Serialize on the exact existing company, envelope, review and assignment. Use the database clock after the lock. Count challenge issuance including resends and failed checks separately across all purposes and attempts. Implement a bounded cooldown and finite rolling budgets with documented conservative defaults, retry behavior and recovery. Keep storage and work bounded per assignment. No raw credential, code, mailbox or IP collection.
- [ ] Return a fixed outcome for enforcement by the later transaction. Document the lock order and how successful issuance or an eligible failed verification commits its counter together with the corresponding credential transition. Deny over-budget operations without extending a lockout indefinitely. Keep the individual challenge limit at five and preserve the separate deployment ingress controls.
- [ ] Test both budgets, boundaries and recovery under trusted time, rollback, duplicate and concurrent-call semantics, malformed input, cross-tenant independence and shared limits after replacement. T45 owns the separate two-connection harness.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Add shared verification budgets before any guest redemption service.

- in_progress — Serialize challenge issuance and failed attempt budgets on the immutable reviewed assignment across invitations and resends. Capture defaults in proposed decision 0042.

- in_review — PR #434 at 33d0778. Hosted run 52029560084 passed. Independent review assigned. Check rolling assignment budgets across credential replacement, clock handling, authorization boundaries and role tests.

- in_review — APPROVE. Hosted run 52029560084 passed. Round 1 approved. Challenge and failure budgets persist across replacements for the same assignment. T45 covers concurrent requests.

- done — PR #434 squash-merged at 3e02db9. Round 1 approved. Challenge and failure budgets persist across replacements for the same assignment. T45 covers concurrent requests.
