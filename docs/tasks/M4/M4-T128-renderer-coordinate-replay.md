# M4-T128 Replay Poppler box selection from the exact admitted decimal tokens

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T128-renderer-coordinate-replay |
| Base | milestone/M4 |
| Depends on | T38, T39, T47, T48, T61, T94, T114, T127 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Detect a renderer coordinate disagreement even inside a single millionth of a point by comparing actual endpoint bits to the pinned lexer and crop selection rules.

## Scope

Internal TypeScript and tests in packages/signing/src/pdf/ and docs/signing-renderer-facts.md. Reference the exact Debian source evidence in T114. Keep the implementation original and AGPL-3.0-or-later. No Poppler code copies, external binaries, dependencies, package exports, renderer or production changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] From the exact admitted source snapshot, recover the selected MediaBox and inherited or default CropBox numeric spans and page identities using the existing bounded reader. Require agreement with the full T48 projection. Include direct and admitted indirect forms and every applicable page. Preserve lexical signs including signed zero and enforce the established token and traversal budgets.
- [ ] Predict binary64 coordinates from the actual arithmetic of the pinned source and the explicitly supported numeric profile. Reproduce axis substitution and clamping in order. Match each T127 MediaBox and effective crop endpoint at the bit level as well as the visible millionths. Require the same ordered document snapshots. Return only complete immutable results or fixed failures. Keep compiler behavior, transform, allocation, process provenance and native interoperability explicit release gates.
- [ ] Test an accepted partial overlap, oversized crop denial, inherited and replaced boxes, indirect numeric references, negative and fractional values, trailing zeros and language conversion differences. Include same-millionth neighboring bits, source mismatch, arithmetic limits, cancellation and rejection in the last document. Use independent expected values and document how to cross-check them with the later qualified native build.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Close same-millionth coordinate ambiguity before comparing actual drawing transforms.

- in_progress — Check selected binary64 coordinates against exact admitted tokens, T48 and T127. No drawing authority.

- in_review — PR #525 at ea1ff9f. Hosted run 52281710449 passed. Independent review assigned. Confirm replay of the selected binary64 endpoints. Keep T61 admission unchanged.

- changes_requested — Round 1 on PR #525. Verify the exact patched Debian Page.cc clamp source including lines 69–192 before citing the range.

- changes_requested — Fix 1 assigned at ea1ff9f. Fix 1. Temporarily allow .github/workflows/m4-t128-source.yml on PR #525 only, following T114 at 6da4a7b with read-only permissions, no secrets, exact branch and repository guards and signed package checks. Cite evidence and remove the temporary workflow before final verification.

- in_review — PR #525 at cf558a7. Hosted run 52288060804 passed. Independent review assigned. Fix 1. Signed-source run 52287901011 matched both patched ranges. Temporary workflow removed.

- in_review — APPROVE. Hosted run 52288060804 passed. Round 2 approved. Authenticated patched source matched both cited ranges. Native interoperability and live drawing remain gated.

- done — PR #525 squash-merged at c07538f. Round 2 approved. Authenticated patched source matched both cited ranges. Native interoperability and live drawing remain gated.
