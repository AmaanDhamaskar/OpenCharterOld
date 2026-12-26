# M4-T29 Enforce PDF input and output limits for each reviewed set

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T29-pdf-limits |
| Base | milestone/M4 |
| Depends on | T11, T16 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Give both processing modes the same admission and resource limits before allocating surfaces or finalizing a reviewed plan.

## Scope

Internal, browser-compatible packages/signing/src/pdf/limits.ts and directly related tests and docs/signing-limits.md. Implement the lowest limits in docs/signing-pdf.md and T11. No dependencies, public exports, PDF parsing, network, changes to the draft validator or processing of document bytes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Check bounded exact per-document and aggregate byte and page projections before processing. Check positive integer render dimensions, per-side and pixel caps before allocation. Include the full signature reservation in candidate and completed lengths. Keep standard and sealed caps distinct. Enforce measured counts against reviewed document order, IDs and versions when matching a validated plan. Reject missing, extra or reordered entries.
- [ ] Cover exact cutoffs and one above for inputs, normalized, candidate and final sets, including multi-document aggregate overflow, a sealed PDF within standard limits, malformed shape, unsafe numeric values and duplicate identities. Use closed Zod checks, detached data and fixed failures.
- [ ] Identify how adapters must independently measure bytes and pages inside the sandbox and apply cumulative work, stream, decompression, parser and wall-clock budgets. This helper alone cannot establish safe PDF contents or authorized access.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Share the resolved processing ceilings across the private and browser paths.

- in_progress — Enforce the PDF profile limits before allocation. Check measured projections against exact reviewed slots for both standard and sealed sets.

- in_review — PR #427 at 403be3f. Hosted run 52015278439 passed. Independent review assigned. Verify review identity, stage-specific counts and reservation overhead in both modes.

- in_review — APPROVE. Hosted run 52015278439 passed. Round 1 approved. Ordered PDF measurements, projected reservation overhead and render limits checked. Consolidate the reservation constant in T38.

- done — PR #427 squash-merged at 878e793. Round 1 approved. Ordered PDF measurements, projected reservation overhead and render limits checked. Consolidate the reservation constant in T38.
