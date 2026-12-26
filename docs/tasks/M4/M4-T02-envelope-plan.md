# M4-T02 Validate document, recipient and field assignments

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T02-envelope-plan |
| Base | milestone/M4 |
| Depends on | none |
| Requirements | SIG-1, SIG-9 |
| Security-sensitive | yes |

## Goal

Give draft preparation a strict, deterministic description of what the sender intends each recipient to do.

## Scope

Add internal platform-neutral Zod schemas and pure validation in packages/signing/src/envelope-plan.ts with focused tests and docs/signing-plan.md. No package exports, persistence, transport, crypto, user authority, PDF parsing or UI. Keep plaintext identity and field values out of this geometry and routing description.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use stable IDs and bounded arrays. Accept one or more distinct documents with validated page counts, unique recipients in explicit serial order or parallel, and five field kinds. Specify the coordinate origin, page numbering, rotation assumptions and integer bounds in page-relative units for placement and rendering.
- [ ] Require every signature field assignment to reference one known signer and a valid document and page. Reject duplicates, ambiguous routing, overflow, malformed rectangles, unknown keys and invalid references. Require an actual signature for every signer. Secure send supports view-only recipients and no signature fields.
- [ ] Exercise ordered and parallel multi-PDF fixtures, all five field kinds, page and coordinate edge cases, malformed inputs and limits. Parsing cannot mutate inputs or treat a draft as approval. Failures must not reveal user data.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Independent pure draft contract for signing and secure send.

- in_progress — Implement the internal plan validator for multiple PDFs, five field types and secure send.

- in_review — PR #402 at 11ef63e. Hosted run 51948972529 passed. Independent review assigned. Verify multi-document coordinates, signer coverage, routing and viewer-only secure sends.

- in_review — APPROVE. Hosted run 51948972529 passed. Round 1 approved. Validated multi-PDF routing, five field types, scaled placement and viewer-only delivery. The final PDF profile will impose additional fit and visibility checks.

- done — PR #402 squash-merged at 9e07750. Round 1 approved. Validated multi-PDF routing, five field types, scaled placement and viewer-only delivery. The final PDF profile will impose additional fit and visibility checks.
