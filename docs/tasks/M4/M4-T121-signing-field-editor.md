# M4-T121 Edit signer fields within the selected page and document grants

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T121-signing-field-editor |
| Base | milestone/M4 |
| Depends on | T02, T14, T16 |
| Requirements | SIG-1, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Provide the common editing behavior for the field placement screen, including keyboard and precise numeric controls. Keep an incomplete draft distinct from a review.

## Scope

Internal browser-safe TypeScript and tests under packages/signing/src/draft/ and docs/signing-field-editor.md. Use T02, T14 and T16. No package exports, UI shell, networking, database access, PDF parsing, consent, approval, external effects or new dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Support starting with no fields, adding all five kinds, selecting, moving, resizing, reassigning and removing a field. Pin the ordered source versions, recipient assignments and explicit grants for the editing session. Keep placement coordinates in exact T02 units on the upright page. Require valid numeric bounds and matching grants for changes. Retain field identity and order across edits. Never synthesize a grant or copy content across a changed review.
- [ ] Allow an incomplete signing draft to be corrected. Keep changes local and reversible, reject stale edits and bound retained state. Before returning a candidate for review use the existing full plan, overlap and document-grant checks. Distinguish a candidate from the later measured geometry, fit, identity, authorization and approval checks. Secure send has no field editor.
- [ ] Test the full add-to-review path for two signers, different document scopes, all five kinds, serial and parallel ordering, limits, touching and overlapping placements, invalid numeric and stale input, pointer and keyboard equivalent changes, and detached results. Include sealed restrictions and the viewer-only path. No private data or unbounded errors.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Start the field placement interface with shared draft operations. Keep authority in the service.

- in_progress — Build reversible field placement operations scoped to the assigned document and page.

- in_review — PR #574 at a9a7ff1. Hosted run 52521706712 passed. Independent review assigned. Check draft edits, document grants and review eligibility. CMS 52521706617 passed.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #574. A selection change during command validation can invalidate the revision.

- changes_requested — Fix 1 assigned at a9a7ff1. Check revision again after validation and cover selection changes during validation with a regression test.

- in_review — PR #574 at d632bbd. Hosted run 52531117627 passed. Independent review assigned. Round 2 checks the revision after command validation. CMS 52531117668 passed.

- in_review — APPROVE. Round 2 on PR #574. Round 2 approved. Local draft operations check pinned grants and reject stale edits after validation.

- done — PR #574 squash-merged at a654033. Round 2 approved. Local draft operations check pinned grants and reject stale edits after validation.
