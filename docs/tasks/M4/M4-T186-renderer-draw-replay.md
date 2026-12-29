# M4-T186 Compare the actual draw window and transform with each admitted page

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T186-renderer-draw-replay |
| Base | milestone/M4 |
| Depends on | T48, T61, T94, T114, T127, T128 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Finish the independent T114 drawing comparison after T128. Detect shifted, clipped or transformed content even if the output dimensions agree.

## Scope

Internal TypeScript and tests under packages/signing/src/pdf/ and docs/signing-renderer-facts.md. Use the exact Debian source evidence from T114. Keep the implementation original and AGPL-3.0-or-later. No upstream source copies, new dependencies, public exports, production calls or native changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind the comparison to the original complete admission, checked review, source snapshots, renderer identity and cancellation signal through T128. Replay the exact binary64 operations for the pinned 144 DPI top-down slice, rotation, drawing window, Gfx transform, pre-integer Splash dimensions and allocation inputs. Require each recorded word to match, including zero signs. Keep T127 and T128 checks and the T48 exact visible extent and raster limits.
- [ ] Require a separate exact visible clip when the actual window extends outside the visible bounds. Reject cuts to visible content, extra visible content, unexpected origins, rounding disagreement and stale or incomplete facts. Document the supported profile and all conservative denials. Return only a complete frozen comparison or the fixed unavailable result. No render grant or trust in a caller-supplied success flag.
- [ ] Test independently derived vectors across all four rotations, negative and translated origins, cropping, fractional padding, pixel boundaries, signed zero, adjacent binary64 words and reordered equal-size pages. Cover a mismatch in the final slot, missing or shifted clip, cancellation and cleanup. Preserve the native interoperability and live preallocation checks as release gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Compare every recorded draw operand before allocating a raster.

- in_progress — Compare exact draw window, visible clip and transform against T128 for every admitted page.

- in_review — PR #577 at 70b95be. Hosted run 52539754199 passed. Independent review assigned. Review exact clip, matrix, window and allocation comparisons. CMS 52539754174 passed.

- in_review — APPROVE. Round 1 on PR #577. Round 1 approved. All four rotations, clipping and allocation inputs checked over the complete set.

- done — PR #577 squash-merged at 06d7e61. Round 1 approved. All four rotations, clipping and allocation inputs checked over the complete set.
