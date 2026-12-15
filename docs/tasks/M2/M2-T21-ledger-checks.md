# M2-T21 Flag share, valuation, approval and evidence exceptions

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T21-ledger-checks |
| Base | milestone/M2 |
| Depends on | T20, T86, T89, T90, T95 |
| Requirements | EQ-5, EQ-6, EQ-7, EQ-8, EQ-9 |
| Security-sensitive | yes |

## Goal

Report deterministic reasons to review a proposed or recorded ledger without altering its contents.

## Scope

packages/equity checks and tests, docs/ledger-checks.md. Coordinate public export. No live rule tools or mutation.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Identify authorized-share limit breaches by class, pool overdraws, option grants with no applicable 409A in the preceding 12 months, transactions without instrument or approval evidence, and potential 83(b) review for restricted stock. Distinguish corporate consent from human posting approval. Provide source IDs, date, severity, calculation and plain next step. No legal conclusions.
- [ ] Check exact anniversary boundaries, future, unrelated and stale valuations, changed authorization, approved and unlinked transactions, missing data, unresolved grants, deterministic output order and non-mutating behavior. A finding never authorizes posting.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T20.

- todo — Use T86 for historical and current issuer and class authorization checks. Retain resolved evidence separately from current exceptions.

- todo — Use T89 for restricted issuance evidence and T90 for class-specific valuation checks, including historical grants. Preserve the separate T24 and T73 consent and instrument states.

- todo — Use T95 for verified evidence per transaction. Flag the two missing links independently.

- in_progress — Assigned the equity server checks API. Reconcile current and historical findings with T20 and T95. Preserve approval and evidence distinctions.

- in_review — PR #183 at 5600aa2. Hosted run 49486450854 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49486450854 passed. Round 1 verified exact pool, share and vesting findings and separate posting and consent checks. The civil cutoff selects transactions and the verified proposal supplies the posting decision.

- done — PR #183 squash-merged at 431a3df. Round 1 verified exact pool, share and vesting findings and separate posting and consent checks. The civil cutoff selects transactions and the verified proposal supplies the posting decision.
