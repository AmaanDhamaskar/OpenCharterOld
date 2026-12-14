# M2-T04 Define and test company-scoped Equity permissions

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T04-equity-permissions |
| Base | milestone/M2 |
| Depends on | none |
| Requirements | ROLE-3, EQ-1, EQ-4, EQ-10, EQ-15, EQ-16 |
| Security-sensitive | yes |

## Goal

Ensure the web and worker can use the same tested mapping of an authenticated role and assigned workspace scopes to permitted Equity actions.

## Scope

Only packages/core Equity permission module and tests, core exports, docs/equity-access.md. No SQL, package manifests, arithmetic, app, agent or UI changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use existing membership and role validation and decision 0013. Distinguish ledger read, proposal, approval, simulation, private scenario management and authorization to share. Fail closed on invalid data, missing Equity scope and guest access. Admin only for ledger approval and approving a share. Member access must depend on Equity scope. Do not infer holdings or holder access from a role. No grant by default.
- [ ] Cover every role, valid and invalid scope combinations and immediate downgrades. Document that current server and RLS checks remain required. No direct grant from this client-usable helper.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment.

- in_progress — Executor assigned the shared permission mapping for Equity in packages/core. Tests must check all roles and invalid or downgraded grants.

- in_review — PR #100 at 6ef29ad. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49258933887 passed. Frozen install, lint, types, units and diff checks passed. Role, scope and current authority checks verified.

- done — PR #100 squash-merged. Company-scoped eligibility helper. Server authorization, RLS and recorded approvals remain mandatory.
