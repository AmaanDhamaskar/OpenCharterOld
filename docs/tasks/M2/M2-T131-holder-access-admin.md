# M2-T131 Review and decide holder access as an administrator

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T131-holder-access-admin |
| Base | milestone/M2 |
| Depends on | T80, T81, T94, T115, T116 |
| Requirements | EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Separate the administrator’s assignment and revocation controls from T39’s much narrower holder view. Give the administrator a usable way to select an exact current membership and posted stakeholder and review the effect before acting.

## Scope

The /equity/holder-access web route, its server-only helpers, dedicated authenticated browser tests and docs/holder-access-admin.md only. Use T94 and current caller-scoped reads. No SQL, new permissions, worker, service role, ledger changes or shared navigation. T35 owns the dashboard link.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the current authorized server workspace, T80 posted rows and the exact T94 read and decision contract. Display the intended recipient, stable IDs, stakeholder, current assignment and effect. Bind both grant versions, action, prior mapping and revision on the server. Require explicit admin confirmation. Preserve access to revoke a reserved unverified recipient when allowed. No speculative writes, automatic retries or identifying data in navigation or diagnostics. Distinguish uncertain outcomes and enable fresh authorized lookup.
- [ ] Test real assignment and revocation with durable audit checks through the existing disposable Equity browser harness. Cover keyboard confirmation, identical stakeholder names, stale or changed grants, cross-company or unauthorized requests, cancellation and a recipient without broad Equity scope. Ensure the decision grants no general ledger or document access. Document T39 integration.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Keep administrator-only data and authority out of the T39 holder page and test the decision path independently.

- in_progress — Assigned /equity/holder-access administrator decisions and browser verification using T94. Keep T39 holder data and T35 dashboard files separate.

- in_review — PR #215 at 9a80e7d. Hosted run 49532551274 passed. Fresh independent review assigned.

- changes_requested — Round 1 found short pages can hide matching recipients. Validate submitted approval with Zod.

- changes_requested — Fix 1 assigned at 9a80e7d. Require a confirmed end of the membership list, validate all confirmation values and test capped results and denials.

- in_review — PR #215 at 466e395. Hosted run 49535593398 passed. Independent round 2 assigned for capped recipient lookup and Zod confirmation checks.

- in_review — APPROVE. Hosted run 49535593398 passed. Round 2 verified paginated email lookup, explicit approval, grant versions, revocation and independent denial of wider ledger and document access.

- done — PR #215 squash-merged at 7190624. Round 2 verified paginated email lookup, explicit approval, grant versions, revocation and independent denial of wider ledger and document access.
