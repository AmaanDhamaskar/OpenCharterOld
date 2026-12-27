# M4-T51 Store protected director contact history and withdrawal

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T51-director-contact-history |
| Base | milestone/M4 |
| Depends on | T26, T43 |
| Requirements | SIG-2, SIG-8, ROLE-5, REC-2, REC-6 |
| Security-sensitive | yes |

## Goal

Give each director at most one current, independently established signing mailbox while preserving exact historical revisions for prior reviews.

## Scope

One additive migration in supabase/migrations, rollback-only supabase/tests and docs/signing-contact-history.md. Use the protected T26 format. Private storage constraints only. No application RPC, new grants, administration UI or document access.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind each immutable contact revision to the exact person, company, record, actor, UTC time and source document version with tenant-qualified references. Enforce an unambiguous contiguous history with a stable record per person and no branching or resurrection of a superseded revision. Allow an explicit withdrawal with no active mailbox. A subsequent establishment must use a fresh revision, even for the same address.
- [ ] Accept only the bounded T26 encrypted shape with exact version identifiers for active records. Store neither plaintext contact fields nor mailbox-derived indexes. Document how to serialize concurrent updates and reads with the company record and later administrator decision, evidence checks and sensitive audit transaction. Withdrawal must invalidate the binding used by pending signing operations.
- [ ] Test establishment, replacement, withdrawal, repeat establishment, missing predecessors, stale or competing revisions, malformed wrappers, actor and evidence links, immutable history, cross-company and cross-person substitutions with synthetic data.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep the active signing mailbox independent of each reviewed delivery copy.

- in_progress — Record immutable protected T26 contact revisions and withdrawal. Preserve history when roles or memberships change. Serialize updates by company and person.

- in_review — PR #443 at 9901bd0. Hosted run 52049514570 passed. Independent review assigned. Verify exact administrator grant, history integrity after withdrawal or revocation, tenant binding and all role tests.

- changes_requested — Round 1 on PR #443. The documented company lock alone cannot protect against grant version changes without a role or scope change.

- changes_requested — Fix 1 assigned at 9901bd0. Specify exact grant row locks and authority rechecks for every protected operation through commit. Preserve the existing storage protection.

- in_review — PR #443 at e4808f0. Hosted run 52052668222 passed. Independent review assigned. Check membership locks and live authority version rechecks through commit alongside the full storage diff.

- in_review — APPROVE. Hosted run 52052668222 passed. Round 2 approved. Exact live grant row locks follow the company lock through protected reads and transitions. Immutable contact history survives withdrawal.

- done — PR #443 squash-merged at d4bc318. Round 2 approved. Exact live grant row locks follow the company lock through protected reads and transitions. Immutable contact history survives withdrawal.
