# M2-T42 Translate financing questions to confirmed simulator inputs

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T42-scenario-language |
| Base | milestone/M2 |
| Depends on | T40, T130, T134 |
| Requirements | EQ-14, EQ-16 |
| Security-sensitive | yes |

## Goal

Add a natural-language simulation flow with an offline interpreter and a narrow injectable adapter for M3.

## Scope

Simulator question interpretation module, proposed-input UI, tests and docs/simulator-language.md. No live model calls, provider imports or ledger actions.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Handle representative round, valuation, pool and allocation questions with an offline path. Validate proposed inputs with strict schemas, mark incomplete or ambiguous terms and require explicit confirmation before evaluating. Run only the deterministic engine. Explain results from its actual output, never accept computed results, company IDs or approvals from an interpreter.
- [ ] Test question to confirmation to result, edits, cancellation, unsupported instructions, prompt injection, no model arithmetic and no ledger writes. Include an offline browser test. Document the M3 handoff and current language limits.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T40, T41.

- todo — T134 supplies the verified simulator session and T130 renders its results. Build the independent question flow at /equity/simulator/question, including an editable confirmation step. No shared page, shell or T41 changes. T133 will link it.

- in_progress — Assigned the offline question, edit and confirmation flow with T134 and T130 on its own route. Include denial and injection tests. Keep M3 inference separate from any calculation.

- in_review — PR #224 at f2cd296. Hosted run 49555240948 passed. Independent review assigned for edit and confirmation boundaries, rejection of unsupported instructions and denial after grant changes.

- changes_requested — Round 1 requested explicit minimum pool semantics. Reject exact targets and reductions and test an existing reserve above the minimum.

- changes_requested — First fix assigned at f2cd296. Keep the question, editable confirmation, adapter contract and engine semantics aligned. Verify zero additions when the minimum is already met.

- in_review — PR #224 at 67c14fe. Hosted run 49559488289 passed. Round 2 assigned. Verify the minimum wording, exact percentage and reduction denials and zero additional pool shares for an 8.3333% existing reserve against a 5% minimum.

- in_review — APPROVE. Hosted run 49559488289 passed. Round 2 verified that a 5% minimum adds zero shares at an existing 8.3333% reserve. Checked edited terms, denied instructions, revoked access and no file overlap on the current base.

- done — PR #224 squash-merged at f12c67f. Round 2 verified that a 5% minimum adds zero shares at an existing 8.3333% reserve. Checked edited terms, denied instructions, revoked access and no file overlap on the current base.
