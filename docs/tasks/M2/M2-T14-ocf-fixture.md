# M2-T14 Create the fictional Lumen Labs OCF package and CI round trip

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T14-ocf-fixture |
| Base | milestone/M2 |
| Depends on | T05, T12, T13 |
| Requirements | EQ-1, EQ-2, EQ-3, EQ-4, EQ-6, EQ-11, EQ-17, REC-8, REC-9, ADM-6 |
| Security-sensitive | yes |

## Goal

Generate a realistic but entirely synthetic financing record that will be used by the M2 exit test.

## Scope

packages/equity test and demo fixtures, tests, docs/DEMO.md only. No edits to upstream data, no posting or model calls.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Build a fictional issuer, holders, stock classes, plan, vesting, valuation and financing history with linked securities. Include the inputs needed to demonstrate the published SAFE case without real people or real investor data. Exercise the main transaction families and keep linked identities coherent.
- [ ] Run strict offline schema validation and lossless export and re-import comparisons in CI, including the decimal spelling and identifiers. Fail on tampered or omitted data. Document expected cap totals and assumptions derived independently of the engine and how to reproduce them.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T05, T12, T13.

- in_progress — Executor assigned the fictional Lumen Labs package. Use only synthetic people and entities, with independent expected holdings and official offline validation. Include the SAFE case and CI round trip.

- in_review — PR #128 at 68e3424. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49301333011 passed. Independent T15 replay of 42 objects passed and capitalization reconciled. T46 covers the UI.

- done — PR #128 squash-merged. Lumen Labs round trip and 10,000,000 fully diluted opening shares verified.
