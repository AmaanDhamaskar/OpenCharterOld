# M4-T162 Move an admitted guest start to its first code-entry proofs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T162-signing-code-flow |
| Base | milestone/M4 |
| Depends on | T35, T87, T88, T120, T155, T156, T160, T161 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Preserve the cookie and initiating tab across the single move from a pending start to code entry. Retain exactly the T120 continuation evidence needed for a lost first issuance reply.

## Scope

Migration 20261201005580 under supabase/migrations/, tests in supabase/tests/, T160 fixture wiring in scripts/db/ and docs/signing-guest-start.md. Private storage and invoker conversion helper only. No public function, role, delivery, verification, resend, continuation command or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Take the precise locked live T156 start only after the T160 authority and parent checks. Require an exact T161 issued operation in this transaction, the exact initial challenge and authenticated scope and the worker's bounded T155 code-entry projection. Bind through opaque tenant-qualified joins. Validate the full closed shape of the supplied projection and compare with the locked state. Reconstruct invitation verifier and other credential facts from existing private rows and never duplicate them in flow storage.
- [ ] Keep the original binding, cookie and tab verifiers and time bounds. Store only fresh distinct current verify, resend, continue and logout verifiers for generation two and the separate first source continue verifier and private correlation per T155. Start the last accepted sequence at zero. Pin UTC millisecond conversions, use the database-stamped challenge time, enforce the exact independent challenge and bundle deadlines and cap the retained source deadline also by original invitation expiry. Keep code entry independent of the consumed invitation's expiry. No raw proofs, user data or bearer material.
- [ ] Atomically remove just the matched start and install the new state without a committed gap. Preserve T156 denial of arbitrary live deletes. Prevent duplicate assignment, reuse of an assigned flow ID or active proof across both stores and alteration of pinned facts. Keep bounded indexes, company locks and independent expiry cleanup for unassigned starts. Fail closed with T87 messages. Document secure retirement, rotation, capacity, continuation and remaining activation gates.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Test eligible conversions, unchanged T156 controls, crossed tenant, issuance and projections, stale transaction, expired deadlines, conflicting proofs, missing and duplicate state, rollback after conversion, post-commit start denial and verifier reuse using disposable isolated fixtures.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Preserve a single tab binding and retained source proof on assignment.

- in_progress — Move the exact T156 start to a single assigned T155 code-entry flow for T161. Keep all worker grants closed.

- in_review — PR #557 at 226b44e. Hosted run 52432337788 passed. Independent review assigned. Round 1 checks conversion, verifier uniqueness, exact issuance and retained proof expiry.

- changes_requested — Round 1 on PR #557. Pin T160 admission to the exact tab before issuance and preserve pending-only expiry cleanup.

- changes_requested — Fix 1 assigned at 226b44e. Include protected T88 transaction-local admission around T160 before consumption, with full RLS tests in 05580. Leave T160 itself read-only. Prove crossed flow denial and qualify start races and scoped cleanup through 05580.

- in_review — PR #557 at c894367. Hosted run 52440028455 passed. Independent review assigned. Round 2 checks exact tab admission, incomplete transactions and pending-only cleanup.

- in_review — APPROVE. Hosted run 52440028455 passed. Round 2 binds the original tab and separates cleanup.

- done — PR #557 squash-merged at 5f255ed. Round 2 approved. Pin the original guest tab and roll back incomplete first code issuance.
