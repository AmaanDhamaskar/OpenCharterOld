# M4-T150 Check every planned field against the exact white background

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T150-signing-field-clearance |
| Base | milestone/M4 |
| Depends on | T16, T29, T84, T85, T86, T130, T134, T145 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Verify the complete T86 clear-space requirement on the normalized RGB reference and the corresponding opaque render before approving field placement.

## Scope

Internal browser-compatible TypeScript and tests under packages/signing/src/pdf/ and docs/signing-marks.md. Consume a private checked renderer boundary with synthetic test implementations. No package exports, writer changes, UI, new dependencies, persisted evidence, real renderer deployment or authority changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the bound T84 or T145 set and exact checked review with T85 whole-pixel bounds and T134 plan preflight. Require every planned field of every assignment, including optional fields, to have exactly white samples over its entire half-open whole-pixel rectangle. Check both the actual normalized RGB samples and the matching authorized unmarked 144 DPI RGBA page. Enforce exact page identity, job, dimensions and opaque alpha. Respect fractional page and clip edges and abutting fields. Never cover a nonwhite term with backing paint.
- [ ] Process one page at a time in the private job. Bound decompression, work, buffers and cumulative page and pixel accounting under the existing limits. Do not invoke a renderer on an unbound or stale plan. Recheck binding and cancellation across asynchronous boundaries, reject missing, changed, duplicate or extra observations, and return only a closed result after the complete set. Keep sealed work browser-only. Document required renderer qualification, trusted caller binding, separate marked render comparisons and remaining approval checks.
- [ ] Exercise T84 and real reopened T145 fixtures, all five kinds, multiple signers and documents, fractional edges, white success, one near-white pixel on each side inside and outside the region, colored and translucent render differences, wrong page, mutated plan, abort and budget exhaustion. Ensure no partial success, private data or cross-assignment output.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Require clear pixels under every field on both the normalized reference and checked unmarked render.

- in_progress — Check normalized and rendered white pixels under every field on fresh and reopened sets.

- in_review — PR #543 at 54f77f2. Hosted run 52376709564 passed. Independent review assigned. Round 1 checks page and job identity, RGB and opaque rendered clearance and aggregate accounting.

- in_review — APPROVE. Hosted run 52376709564 passed. Round 1 approved. Every field must have white pixels in both the reviewed background and the checked unmarked render. Production rendering remains gated.

- done — PR #543 squash-merged at d079011. Round 1 approved. Every field must have white pixels in both the reviewed background and the checked unmarked render. Production rendering remains gated.
