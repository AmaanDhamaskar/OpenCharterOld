# M4-T112 Store immutable outcomes for exact guest verification operations

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T112-signing-code-receipts |
| Base | milestone/M4 |
| Depends on | T34, T35, T36, T42, T87, T88, T111 |
| Requirements | SIG-2, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Preserve an exact guest code verification outcome for protected recovery even after the last allowed failure or challenge replacement.

## Scope

Only one private storage migration under supabase/migrations/ beginning at 20261201005450, isolated tests under supabase/tests/ and docs/signing-code-receipts.md. Follow ADR 0059 and the code receipt contract. No service login, policy grants to callers, external RPCs, release, live verification or cookie changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Keep a single immutable outcome per company and internal operation. Bind every field in T88's code verification receipt, with exact tenant-qualified assignment, review, purpose, attempt and challenge links. Permit only the correct terminal outcome. Enforce the applicable immutable parent and transition evidence at insertion, including the exact failed operation in the T42 budget for denial or a consumed challenge with a successful session for creation. Preserve the receipt after budget aging, supersession and revocation. Explicitly separate caller checks that require the later locked finish context.
- [ ] Reject conflicting UUID reuse, inconsistent scope and unsubstantiated outcomes. No stored credential, verifier, bearer, session locator, code-derived value or delivery address in the receipt. No recovery or public lookup before the qualified transaction roles. Document the exact insert and recovery paths, fixed T87 diagnostics and required later fresh-connection tests.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Test a real synthetic metered fifth failure and a successful verification, exact receipt survival across replacement, stale evidence, incorrect purpose and null attempt, wrong challenge and duplicate operation, crossed tenant and rollback of counters, session and receipt. Require one atomic result with no partial history.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Serialize after 05440. Record only the exact scoped worker outcome.

- in_progress — Add migration 05450 for immutable scoped guest code outcomes without retaining credentials or conferring authority.

- in_review — PR #497 at 8592dbc. Hosted run 52188614879 passed. Independent review assigned. Check the exact failure or consumed session evidence, immutable recovery and RLS boundaries.

- in_review — APPROVE. Hosted run 52188614879 passed. Round 1 approved. Keep comparison and exact fresh writes under the T88 finish locks. Add a stale-consumption control during fresh-connection qualification.

- done — PR #497 squash-merged at 219b032. Round 1 approved. Keep comparison and exact fresh writes under the T88 finish locks. Add a stale-consumption control during fresh-connection qualification.
