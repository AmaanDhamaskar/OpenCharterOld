# M2-T111 Build native OCF issuances and completed financing records

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T111-issuance-builders |
| Base | milestone/M2 |
| Depends on | T05, T15, T20, T63, T77, T85 |
| Requirements | EQ-1, EQ-2, EQ-3, EQ-4, EQ-7, EQ-11 |
| Security-sensitive | yes |

## Goal

Supply the T33 issuance forms with strictly checked OCF objects for the authorized current ledger. Represent completed financings from explicit terms and preserve exact user inputs.

## Scope

New apps/web/lib/equity/issuance-builders modules, tests and docs/equity-issuance-builders.md. Use existing server validators. No setup builders, package changes, arithmetic, network, routes, UI or storage.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Convert strict bounded inputs for common and preferred stock, options, restricted stock, warrants, SAFEs and notes to the T77 native source bytes. Include completed financing evidence in the OCF objects where applicable. Preserve exact prices, amounts, dates, investors and contractual choices. Check identities, classes, plan and terms against a supplied verified ledger and batch. Reject unsupported choices and malformed, ambiguous or additional fields. No guessed terms or independent arithmetic.
- [ ] Use production pinned validators and replay on synthetic issuances for every family and show T85 reads the intended completed financing. Cover exact decimal preservation, wrong or stale references, conflicting identities, invalid dates, extraneous fields, input immutability and fixed errors. Document T33 integration, including T24 separate instrument and consent version links and T69 authoritative validation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Keep T33 presentation and evidence selection separate from constructing issuance records.

- in_progress — Assigned server-only issuance and financing builders with production replay tests. Keep changes separate from T109 setup and T69 preview.

- in_review — PR #187 at 82fc650. Hosted run 49490568224 passed. Fresh independent review assigned.

- changes_requested — Round 1 needs explicit exemptions and representable termination windows under the pinned OCF and replay rules. Fix queued for the next executor slot.

- changes_requested — Fix 1 assigned. Preserve documented exemptions and validate representable exercise windows. Use existing exports only.

- in_review — PR #187 at 4a08889. Hosted run 49494332596 passed. Round 2 assigned to verify exemptions, exact terms and supported exercise windows.

- in_review — APPROVE. Hosted run 49494332596 passed. Round 2 verified the exemption and exercise-window fixes, including 221,410 date boundaries and exact financing amounts above the safe integer range.

- done — PR #187 squash-merged at 7b1191b. Round 2 verified the exemption and exercise-window fixes, including 221,410 date boundaries and exact financing amounts above the safe integer range.
