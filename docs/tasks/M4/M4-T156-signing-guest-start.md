# M4-T156 Bound and store pending guest starts under the company lock

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T156-signing-guest-start |
| Base | milestone/M4 |
| Depends on | T35, T42, T87, T88, T109, T120, T132, T155 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Persist only the unassigned T120 start state for an explicit, admitted request. Bound creation, retention and stale start cleanup even under concurrent tabs.

## Scope

One migration at 20261201005550 under supabase/migrations/, rollback-only synthetic tests under supabase/tests/ and docs/signing-guest-start.md. Private invoker functions with no application grants. No admission to invitations, assigned flow transition, metering of an assignment, authentication, mail or other effects.

## May touch

Only the paths above, directly related tests and documentation. For the requested independent-session tests, also use the following paths.

Extend the network-free disposable PostgreSQL harness under scripts/db/, focused isolated cases in supabase/tests/isolated/ if needed, one workspace step in .github/workflows/verify.yml and docs/signing-guest-start.md. Use T93 and the real migrations through T156. No further migrations, persistent grants, application code, service connection or real credentials.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use independent Read Committed sessions with deterministic synchronization. Verify the actual blocker with pg_blocking_pids before releasing it. Race two T155-shaped starts for the last live slot. Prove one winner upon commit, available capacity upon rollback and independence across companies. Check a pending start whose expiry passes during the wait and confirm the exact fixed denial and no inserted row.
- [ ] Prove competing start and bounded retirement near the retained limit observe committed state after waiting. Check rollback, earliest-expiry ordering, no deletion of a live start, and no change to another company. Verify exact counts and errors without printing private data. Avoid wall-clock sleeps for ordering and avoid production clock overrides.
- [ ] Run automatically with the hosted workspace suite. Bound waits and runtime, ensure teardown on success and failure, and retain all existing CI checks. Explain what the privileged race harness proves and what still requires authenticated broker, worker and non-bypass role qualification.
- [ ] Match T155's exact start projection under the independently pinned company, origin context, landing family, flow UUID and generations. Keep only the required control metadata, binding, tab and per-command verifiers for redeem, continue and logout. Enforce canonical lengths, distinct proofs, exclusive expiry and the fifteen-minute absolute maximum using a trusted clock after waiting. Bind every selector to the configured company. Never persist raw cookie, invitation, nonce, code, key or identifying request data.
- [ ] Implement fixed private invoker creation and bounded retirement of expired unassigned starts. Require company-first serialization at Read Committed with fresh statements after waits. Cap live and retained starts per company with an explicit finite limit, bounded cleanup work and documented behavior when saturated. Reject duplicates and changes to live starts. Permit no retirement through this path after the flow is assigned. Fail closed with T87 diagnostics. Do not grant access to browser, Agent or service roles.
- [ ] Use synthetic fixtures for independent tabs and tenants, cap and recovery after expiry, malformed, crossed and duplicate bindings, wrong deadlines, unauthorized edits, rollback and absence of any T34 to T36 or T42 changes. Document worker proof checks, independent ingress controls, later locked conversion and required activation tests.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Serialize pending starts ahead of invitation admission and authenticated code issuance.

- in_progress — Serialize and cap unassigned T155 guest starts in migration 05550. No credential or delivery effects.

- in_review — PR #549 at 985f056. Hosted run 52392199523 passed. Independent review assigned. Round 1 checks company serialization, exact start state, caps, bounded expiry and forced RLS.

- changes_requested — Round 1 on PR #549. Require the T159 SQL race checks before merging T156. Move the independent-session regressions into this PR.

- changes_requested — Fix 1 assigned at 985f056. Include the two-session races from T159 in the T156 PR before re-review.

- in_review — PR #549 at d7c9ecd. Hosted run 52398246657 passed. Independent review assigned. Round 2 checks the independent-session tests for last-slot contention, expiry while waiting and retirement visibility.

- in_review — APPROVE. Hosted run 52398246657 passed. Round 2 approved. Migration 05550 caps starts at 16 live and 32 retained per company. The two-session races passed on isolated PostgreSQL.

- done — PR #549 squash-merged at cacd474. Round 2 approved. Migration 05550 caps starts at 16 live and 32 retained per company. The two-session races passed on isolated PostgreSQL.
