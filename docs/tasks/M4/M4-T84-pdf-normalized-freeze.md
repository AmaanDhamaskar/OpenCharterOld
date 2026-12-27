# M4-T84 Freeze and recheck the complete normalized PDF set

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T84-pdf-normalized-freeze |
| Base | milestone/M4 |
| Depends on | T29, T48, T61, T83 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Return the exact bytes that the administrator will review after every source page has been normalized.

## Scope

Only internal platform-neutral helpers and tests in packages/signing/src/pdf/ and the documentation named here. Follow docs/signing-pdf.md, T29, ADR 0043 and T53. Use the injected qualified writer if needed. No package exports, dependencies, UI, production wiring, network, source PDF loading by the writer, logs or partial results. Add docs/signing-normalized.md. Serialize only T83 output. No field marks or signature reservation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the same reviewed plan and admitted ordered T61 source set, with a trusted adapter bound to the exact source and each page. Enforce the smaller mode-specific per-document and remaining set budgets throughout. Consume a fresh background once. Validate count, object and byte bounds before writer output allocation and recheck actual bytes. Process documents and pages sequentially.
- [ ] Check the T39 layout, T47 actual order and T48 geometry of each result against T83, enforce the closed object and resource profile and check measured normalized lengths through T29 matchReviewedPdfSet. Reject any disagreement. Return detached read-only facts and private immutable blobs only after complete success. Keep plaintext commitments local in sealed mode. Document how later candidate checks use these exact authenticated bytes.
- [ ] Exercise the qualified writer with two documents, fractional page geometry and both modes, including secure send. Test changed or crossed slots, output caps including the final slot, trailing data, late failure, cancellation and caller mutation. Verify that no partial artifact escapes.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Freeze all normalized slots before any review or encryption.

- in_progress — Serialize the checked T83 backgrounds within exact T29 limits, reopen and verify each, and freeze only the complete ordered set.

- in_review — PR #487 at 1429531. Hosted run 52159877336 passed. Independent review assigned. Round 1 checks complete ordered normalization, exact writer measurement and mutation defenses. CMS receipt run 52159877372 passed.

- in_review — APPROVE. Hosted run 52159877336 passed. Round 1 approved. Exact classic writer sizing, closed output verification and immutable normalized sets for standard, sealed and secure send.

- done — PR #487 squash-merged at 02919cb. Round 1 approved. Exact classic writer sizing, closed output verification and immutable normalized sets for standard, sealed and secure send.
