# M4-T160 Match a live initial invitation to its pending guest flow

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T160-signing-guest-redemption-lock |
| Base | milestone/M4 |
| Depends on | T34, T42, T51, T77, T87, T88, T95, T98, T118, T120, T124, T141, T142, T147, T148, T155, T156 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Implement the common database lock and scope checks for first redemption of an initial sign or view invitation. Require the exact issued credential and the exact pending T155 flow before later metering or issuance.

## Scope

One migration at 20261201005560 under supabase/migrations/, synthetic isolated tests under supabase/tests/, T147 migration selection and synthetic case invocation in scripts/db/agent_run_authority_race.sh if needed and docs/signing-guest-redemption.md. Private invoker helper only. No new tables, grants, new credential, meter write, outbox, user-visible response, attempt delivery or live invocation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require a worker-authenticated T13 scope and verifier under the independent configured company, exact purpose, expiry and active generation. Identify the matching T124 initial intent after the company lock and reuse the T141 eligibility locks. Match the exact T95 decision and reviewed assignment, eligible role and stage, T142 issued closure and a non-null T118 issuance ID. Require the matching committed T147 dispatch and exclude a definite failure. Preserve unknown or late observations as history. Never treat a marker or receipt as guest proof. No later serial or final-confirmation admission in this helper.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Follow T88 and T120 through the precise invitation and only then T156 unassigned flow lock. Recheck unconsumed, unrevoked, unsuperseded state, exact sign or view family, company, configured origin, proof versions and worker-selected flow against locked state. Sample trusted time again after waits, including every applicable live credential and authority deadline. Require fresh statements, retain locks through commit and keep all failures within T87.
- [ ] Return only the minimum exact locked facts for the private worker to authenticate T155 proofs before continuing in the same transaction. Document T13 checks before lookup, the worker's independent T79 review, source, grant, stage and T117 roster checks and the remaining atomic consumption, T42, challenge and outbox steps. Use the initial delivery scope only and add no execute privilege for application roles.
- [ ] Exercise both eligible families and crossed company, assignment, origin, flow, family, generation and verifier. Reject stale, expired, consumed, missing issuance, uncommitted dispatch, conflicting authority and definite failure. Check no writes, fixed failure messages and effective function ACLs. Use rollback-only synthetic fixtures and T147's disposable network-free database for prior-commit cases.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Match initial authority and exact locked invitation and start before first code issuance.

- in_progress — Lock and verify the exact issued invitation and pending guest start before any challenge or delivery effects.

- in_review — PR #551 at 9fa303d. Hosted run 52405982123 passed. Independent review assigned. Round 1 checks the initial sign and view locks, committed dispatch and proof projection.

- changes_requested — Round 1 on PR #551. Upgrade the assignment lock and test waits, same-company family and legacy identity.

- changes_requested — Fix 1 assigned at 9fa303d. Take the exact assignment FOR NO KEY UPDATE before credentials. Cover all three findings. Scope includes scripts/db/ synthetic redemption fixtures and coordination on disposable PostgreSQL.

- in_review — PR #551 at 0a5b201. Hosted run 52412474219 passed. Independent review assigned. Round 2 checks assignment lock order and concurrent changes during redemption.

- in_review — APPROVE. Hosted run 52412474219 passed. Round 2 approved. Rechecked exact initial dispatch and guest start with assignment lock and isolated two-session tests.

- done — PR #551 squash-merged at ed23b92. Round 2 approved. Rechecked exact initial dispatch and guest start with assignment lock and isolated two-session tests.
