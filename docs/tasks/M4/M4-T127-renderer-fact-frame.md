# M4-T127 Check the complete renderer facts frame before accepting any page

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T127-renderer-fact-frame |
| Base | milestone/M4 |
| Depends on | T29, T48, T61, T74, T76, T94, T114 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Decode the proposed ADR 0073 observations and compare every ordered page to the independent exact geometry and immutable source selection. Keep full binary replay and drawing gated separately.

## Scope

Internal TypeScript and tests under packages/signing/src/pdf/ and docs/signing-renderer-facts.md. No changes to T94 serialization, source admission, renderer calls, deployment or package exports. Use synthetic fixtures only. No new dependency or external process.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bound before allocating or decoding. Enforce the exact big-endian v1 set, document and page layouts, version, profile identity, source lengths and digests, order, count, identity, generation, rotation, slice, dimensions, finite coordinates, permitted flags, clip encoding and exact EOF. Use independent trusted expectations. Check the complete T29 set and each residual budget. Reject partial, stale, oversized or inconsistent results, including late failure. Preserve raw bits for the later comparison.
- [ ] Use integer arithmetic on binary64 observations to compare MediaBox and post-clamp CropBox with the exact T48 media and visible intersection millionths. Reject ties, out-of-range coordinates, reversed or empty boxes, unsupported rotation and pixel rounding disagreement. Document the binding to the same trusted source and the remaining token replay, clipping, matrix and live draw checks. Return detached immutable facts or a fixed failure. No checked frame grants permission to draw.
- [ ] Test multiple documents, identity swaps on equal-size pages, all four rotations, shifted origins, accepted and denied partial crops from T114, missing and explicit clips, signed zero, ties where representable, nonfinite values, malformed counts, last-slot failure, cap and overflow, truncation, trailing bytes and mutation. Include an independently built known frame. Demonstrate that exact same-cell bit verification is left to the separate replay gate.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind the bounded renderer facts to T48 and the ordered immutable source set.

- in_progress — Bind ADR 0073 renderer facts to T48 geometry and exact source selection. Keep native draw and release gated.

- in_review — PR #523 at 06f1ce3. Hosted run 52275478741 passed. Independent review assigned. Check the full frame, binary64 geometry comparison and residual budgets before T128.

- in_review — APPROVE. Hosted run 52275478741 passed. Round 1 approved. Complete bounded frame and millionths checked. T128 must match the actual binary64 endpoints.

- done — PR #523 squash-merged at ea4537d. Round 1 approved. Complete bounded frame and millionths checked. T128 must match the actual binary64 endpoints.
