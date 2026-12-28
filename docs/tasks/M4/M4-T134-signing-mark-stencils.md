# M4-T134 Build exact mark stencils from the reviewed draft

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T134-signing-mark-stencils |
| Base | milestone/M4 |
| Depends on | T17, T85, T86, T133 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Convert one accepted private draft to the canonical bounded one-bit appearance for each granted field, with the same layout for preview and assembly.

## Scope

Internal browser-compatible signing helpers and tests under packages/signing/src/pdf/ and docs/signing-marks.md. Use the T17 validator and T85 geometry for an exact checked set, and T133 for glyphs. No message traffic, mark transmission, PDF serialization, public export, display, storage or confirmation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the authenticated caller's original checked review, measured normalized set and exact assignment. Rerun the applicable T17 and T85 checks, preserving reviewed order and scope. Independently preflight minimum layout for every planned field, then verify exact fit for the assignment's current values. Return no raw values or unused fields. Preserve dates, spaces and exact scalars. Do not supply an alternative for unsupported values.
- [ ] Implement the fixed masks for all five field kinds, including both checkbox states, byte packing, zero padding and exact top-left placement with T86 margins. Bound dimensions and total byte and field work before allocating, invalidate on cancellation and retain no partial results. Ensure private bytes are independently owned. Keep sensitive data out of diagnostics.
- [ ] Test multi-page, multi-signer and multi-document fixtures against independent byte and coordinate samples. Cover abutting fields, fractional pages, exact fits, unsupported glyphs, unchecked boxes, overflows, assignment and review substitutions, missing or duplicate values, changed input, caller mutation and cancellation. Document where actual background clearance, rendering and display remain mandatory.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Build the approved appearance grammar before writing any page or transferring any private evidence.

- in_progress — Use T133 and the checked T85 geometry to build exact stencils for all five field kinds. Keep masks private.

- in_review — PR #532 at 284fa35. Hosted run 52317016112 passed. Independent review assigned. Check T86 positioning, exact field mask bytes, private assignment binding and bounded allocation.

- changes_requested — Round 1 on PR #532. The mark operation can substitute a whole assignment, draft and scope together. Bind scope to the original rendition.

- changes_requested — Fix 1 assigned at 284fa35. Capture the authenticated scope before yielding in the T84 private job and keep it with the checked set. Deny unbound jobs for mark construction. Verify substitutions, mutation and the original valid path.

- in_review — PR #532 at e535523. Hosted run 52323165418 passed. Independent review assigned. Fix 1. Check the T84 scope snapshot and coordinated cross-revision substitutions.

- in_review — APPROVE. Hosted run 52323165418 passed. Round 2 approved. Bind the T17 scope at T84 creation and pack T86 stencils for all five field kinds. Display and clearance checks remain required.

- done — PR #532 squash-merged at 859605f. Round 2 approved. Bind the T17 scope at T84 creation and pack T86 stencils for all five field kinds. Display and clearance checks remain required.
