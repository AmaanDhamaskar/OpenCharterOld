# M4-T85 Bind field rectangles to measured normalized pages

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T85-pdf-field-coordinates |
| Base | milestone/M4 |
| Depends on | T14, T17, T29, T48, T84 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Map each reviewed rectangle exactly once into the actual normalized page for preview, mark drawing and verification.

## Scope

Only internal platform-neutral helpers and tests in packages/signing/src/pdf/ and the documentation named here. Follow docs/signing-pdf.md, T29, ADR 0043 and T53. Use the injected qualified writer if needed. No package exports, dependencies, UI, production wiring, network, source PDF loading by the writer, logs or partial results. Add docs/signing-field-geometry.md. No text shaping, marks, participant entry or approval.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require a complete independently checked plan, exact normalized slot identities and measured physical geometry. Recheck T14 and the T29 set. Preserve reviewed field order and assignment. Map each top-left plan rectangle to the bottom-left PDF coordinate frame and corresponding top-left pixel bounds with exact integer or rational arithmetic. No second source rotation or scaling of the fractional remainder.
- [ ] Define conservative serialization and inset or clipping rules. Prove the final rectangles stay within the exact assigned area, stay positive and cannot introduce overlaps or paint outside an adjacent field. Reject unrepresentable, collapsed or too-small regions. Keep the actual fit and visibility checks mandatory.
- [ ] Test all five kinds, all corners, abutting rectangles, tiny spans, different pages and documents, serial and parallel routing, fractional extents, measured order and count disagreements, mutation, and agreement with T84 output. Return only frozen facts or fixed failures.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind the reviewed plan to actual page coordinates before drawing marks.

- in_progress — Map reviewed fields to measured normalized pages using exact integer or rational coordinates. Exercise the T84 output.

- in_review — PR #501 at 7a59f1b. Hosted run 52199785841 passed. Independent review assigned. Check measured geometry, order, exact clipping and binding to the admitted review. Both CMS jobs passed in 52199785889.

- changes_requested — Round 1 on PR #501. Test cancellation after successful normalization and mapping.

- changes_requested — Fix 1 assigned at 7a59f1b. Add regression coverage for abort after freeze and a short renderer stream missing its last page.

- in_review — PR #501 at c921f6c. Hosted run 52204538107 passed. Independent review assigned. Round 2 checks post-freeze cancellation and premature renderer end. CMS qualification passed in 52204538133.

- in_review — APPROVE. Hosted run 52204538107 passed. Round 2 approved. Exact geometry and inward clips verified with 22,080 rectangles and 5,000 abutting pairs. Mark appearance remains T86.

- done — PR #501 squash-merged at cbd0f30. Round 2 approved. Exact geometry and inward clips verified with 22,080 rectangles and 5,000 abutting pairs. Mark appearance remains T86.
