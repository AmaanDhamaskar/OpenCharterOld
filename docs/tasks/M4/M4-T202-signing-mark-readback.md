# M4-T202 Independently check the marked preview against its reviewed PDF

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T202-signing-mark-readback |
| Base | milestone/M4 |
| Depends on | T54, T85, T86, T130, T145, T150, T188, T193 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Validate the actual serialized T193 preview before any renderer or confirmation sees it.

## Scope

Internal browser-compatible modules and synthetic tests in packages/signing/src/pdf/ and docs/signing-marks.md. No public exports, new dependencies, UI, deployment, document release or signing authority.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the strict reader on the exact owned bytes. Resolve the actual page tree and account for every object, span and reference under the closed writer profile including the T54 reservation where applicable. Require the exact authorized slot, page order, physical dimensions, encoded RGB bytes and placement from the authenticated background. Deny hidden structures, unexpected resources or operations and omissions.
- [ ] Check the T86 mask profiles, resource and field order, complete clipped drawing, matrix operands and exact stencil bytes against the independent checked assignment and draft. Obtain an independent fresh T188 owner, measured set and T150 clearance for readback against the same authenticated review and draft. The T193 writer must invalidate its own job at the end of serialization. Keep the exact private preview bound to its original slot, review, assignment and draft across that transition. Reject stale or revoked jobs. Bound work and output and issue only a private checked result for T203. No raw private content in diagnostics.
- [ ] Exercise real serialized T193 examples and independent fixtures covering both lanes, fractional dimensions, every field, no-mark pages and multiple signers. Test agreement failures for background, geometry, object graph, masks, padding, placement, repeated or omitted operations, crossed scope and cancellation. Document the independent render gate.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check the serialized drawing independently of the writer.

- todo — Use a fresh independent readback job after the T193 writer clears its buffers.

- in_progress — Use a fresh T188 job and independent strict PDF reader to compare the serialized preview against the checked review and draft.

- in_review — PR #594 at b93d5c7. Hosted run 52645490141 passed. Independent review assigned. Check the independent reader, exact original background and single-use handoff to T203.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #594. The reader accepts extra comments after an object header and noncanonical T54 range widths.

- changes_requested — Fix 1 assigned at b93d5c7. Require writer framing across object boundaries and exact T54 range formatting. Cover both cases with independent fixtures and the actual writer.

- changes_requested — Automated cybersecurity screening interrupted the executor after publishing 68bce37 on PR #594. I checked the published PDF formatting changes. Resume with read-only CI verification of this commit.

- in_review — PR #594 at 68bce37. Hosted run 52652375253 passed. Independent review assigned. The same executor verified existing CI read-only after automated screening interrupted the original run. Check exact object and T54 framing.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #594. Readback checks the projected object count but parses the actual graph before applying the remaining allowance.

- changes_requested — Fix 2 assigned at 68bce37. Bound the cross-reference count before parsing any object and prove early rejection. Preserve exact framing and the existing reader limits.

- in_review — PR #594 at 1d7ac93. Hosted run 52658535102 passed. Independent review assigned. Check the remaining object allowance before parsing the graph and at the exact boundary.

- in_review — APPROVE. Round 3 on PR #594. Round 3 approved. Readback enforces the residual object count before parsing, strict framing and revocable preview custody.

- done — PR #594 squash-merged at d524bf2. Round 3 approved. Readback enforces the residual object count before parsing, strict framing and revocable preview custody.
