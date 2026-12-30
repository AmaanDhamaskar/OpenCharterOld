# M4-T198 Finish a metered denial or create one verified guest session

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T198-signing-verify-finish |
| Base | milestone/M4 |
| Depends on | T10, T35, T36, T42, T87, T88, T112, T184, T189, T194, T195, T196, T197, T212 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Apply the exact credential worker comparison once and record its outcome atomically on the original transaction.

## Scope

Private invoker migration 20261201005690 under supabase/migrations/, tests under supabase/tests/ and scripts/db/, and docs/signing-code-receipts.md. Use the disposable network-free PostgreSQL harness and fixed T87 diagnostics. No runtime grants, public functions, production activation, browser or mail changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Consume only the exact pending T196 continuation on the same backend, top-level transaction and login. Recheck the entire locked scope, admission, versions, attempt counts and fresh deadline before effects. Accept only T194's completed comparison outcomes. Require rollback on rejection, error or conflict. Keep the preparation guard effective on every failed finish. Force deferred checks before reporting success. Keep T196 preparations immutable. T197 binding insertion alone must still fail deferred checks. If a separate immutable finish table is needed, follow the checks below.
- [ ] Use T212 for the unequal branch. On inequality increment the exact challenge once, charge T42 once and write one T112 metered denial even for the fifth failure. Only install a fresh T155 retry generation for a still eligible challenge under the same locks. On equality consume the challenge, install exactly one scoped T36 session and T197 binding and record T112 session creation. Retire pending authority and keep continuation unavailable in both paths. Append one T10 verified event on success, using the exact recipient assignment, immutable review commitment and the opaque identity of the verification evidence. Preserve the link to the original challenge, assignment, delivery and reviewed contact for later certificate checks. Enforce the plain receipt insert and fixed bounded private response. Do not release a cookie or any transient secret.
- [ ] Test both families, unequal, exhaustion and success with real T196 prepare. Prove failure after each effect is atomic, wrong or duplicate finish cannot commit, and two competing calls produce one outcome. Cover crossed connection, stale deadline, wrong projection, receipt conflict and preserved history. Document the exact worker checks, recovery and later restricted role qualification.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Complete both terminal paths under the verification locks.

- todo — Use the T212 denial writer and complete the common guard and equality path after both T197 and T212.

- todo — Require the T10 verification event in the same commit as the exact T197 session binding.

- in_progress — Use T212, T197 and T10 under the T196 locks. Require paired finish evidence before commit for both receipt outcomes.

- in_review — PR #602 at e3adf55. Hosted run 52681555131 passed. Independent review assigned. Check atomic pairing, evidence, RLS and competing attempts. T199 covers isolated exchange. Production roles remain separate under T88.

- in_review — APPROVE. Round 1 on PR #602. Round 1 approved. One confirmed session and verified journal event under contention. Denials close once with the exact receipt. Private access remains disabled.

- done — PR #602 squash-merged at 9be8db5. Round 1 approved. One confirmed session and verified journal event under contention. Denials close once with the exact receipt. Private access remains disabled.
