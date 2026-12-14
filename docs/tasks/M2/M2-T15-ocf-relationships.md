# M2-T15 Verify ledger object references and deterministic replay order

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | in_review |
| Branch | task/M2-T15-ocf-relationships |
| Base | milestone/M2 |
| Depends on | T05 |
| Requirements | EQ-1, EQ-2, EQ-3, EQ-4, EQ-11 |
| Security-sensitive | yes |

## Goal

Define a pure checked index of schema-validated OCF objects and consistent ordering for dated transactions.

## Scope

Only internal packages/equity OCF reference and ordering modules, tests and docs/ocf-references.md. No shared package entry, storage, mutation or quantitative formulas.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T05 validation. Enforce one issuer, unique IDs, type-correct references to holders, class, plan, valuation, financing, vesting, parent and resulting securities where present. Distinguish OCF IDs from tenant IDs and security IDs from transaction IDs. Check cycles, duplicate or inconsistent parent/result edges and unsupported transaction kinds explicitly. Preserve authoritative inputs. Do not fetch document URLs.
- [ ] Resolve same-date ordering by applicable dependencies and stable documented tie-breaks. Never use future data in a past snapshot. Include synthetic golden and negative cases for broken references, mixed record types, ordering and bounds.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T05.

- in_progress — Executor assigned the internal reference and replay index. Keep one issuer, distinct ID domains, typed links and deterministic ordering. No shared API or arithmetic changes.

- in_review — PR #114 at 36d1de0. Fresh independent review assigned.

- changes_requested — Round 1 found rejected award returns, missing concrete vesting dependencies and a balance changing plans without an explicit return.

- changes_requested — Fix 1 assigned. Support plan-backed award returns and transitive vesting order per security. Preserve the original plan on balances and allow explicit returns to a different plan.

- in_review — PR #114 at aa6e389. Fix 1 covers award returns, plan preservation and transitive vesting order. Independent second review assigned.

- changes_requested — Round 2 verified vesting order on 80 graphs. Remaining gaps affect planless balances, award class eligibility and same-day capitalization dependencies.

- changes_requested — Fix 2 assigned. Preserve absence of a plan on balances, enforce plan class eligibility for both exercise and release including inherited plans, and order explicitly included capitalization securities before conversion.

- in_review — PR #114 at a41c46f. Fix 2 preserves planless balances, validates settlement class eligibility and orders explicitly included capitalization. All 46 index tests passed. Independent third review assigned.
