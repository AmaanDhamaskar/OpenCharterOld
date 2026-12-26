# M4-T14 Reject obscured or ambiguous field placements

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T14-placement-checks |
| Base | milestone/M4 |
| Depends on | T02 |
| Requirements | SIG-1, SIG-3, SIG-5 |
| Security-sensitive | yes |

## Goal

Prevent overlapping marks on the same page from obscuring another field or signature at review and finalization. Keep the draft validator available while users reposition fields.

## Scope

Add an internal browser-compatible placement validator and tests under packages/signing/src/placement-checks*.ts. Document in docs/signing-placement.md. Consume the existing T02 parser. No edits to the parser, public exports, PDF tooling, consent behavior, database, UI or authority checks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Parse the bounded draft using T02. Return a deterministic safe failure when positive-area field interiors intersect on the same visible page of the same document. Cover all five field kinds and all recipients together, including parallel and serial signers. Allow touching edges and separate pages and documents. Use exact integer geometry in the reviewed coordinate system.
- [ ] Permit secure send with no fields. Keep input unchanged, never expose submitted values in failures and never imply authority from a successful geometry check. State that actual renderer fit, font, clipping, physical page and pixel checks must follow. Preserve the browser-only sealed boundary with no Node or service imports.
- [ ] Test exact coincidence across kinds or signers, containment, partial overlap, edge and corner contact, a one-unit gap, reordered arrays, invalid references, both routing modes and an upper-bound plan. Include a draft accepted by T02 that cannot proceed to confirmation until moved.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check mark visibility before an immutable review.

- in_progress — Check integer geometry across every recipient before review. Preserve editable drafts and keep renderer checks separate.

- in_review — PR #404 at 39cadc7. Hosted run 51953051772 passed. Independent review assigned. Check all five marks across signer assignments including exact intersections and touching edges.

- in_review — APPROVE. Hosted run 51953051772 passed. Round 1 approved. All 194,481 independently checked rectangle pairs agreed. Require this check before immutable review and finalization.

- done — PR #404 squash-merged at 8fa1155. Round 1 approved. All 194,481 independently checked rectangle pairs agreed. Require this check before immutable review and finalization.
