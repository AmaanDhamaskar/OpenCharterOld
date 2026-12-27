# M4-T61 Check a complete PDF source set before rendering

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T61-pdf-source-admission |
| Base | milestone/M4 |
| Depends on | T29, T48, T49, T50, T59, T60 |
| Requirements | SIG-1, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Make all structural, geometric, decoded resource and drawing limits mandatory for one ordered signing source set.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Only internal orchestration of the validated PDF stages and docs/signing-source-admission.md. No ingress, authorization, renderer calls, isolated launcher or transfer to another process.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Start from the independent T29 reviewed input projection and bounded actual source snapshots. Match order, identity, sizes and actual page counts. Require every structural and content check on the very same snapshot before rendering. Charge cumulative page, pixel, stream and drawing work across the set. Guard byte and work ceilings before copying or allocating and preserve the one-document-at-a-time processing model.
- [ ] Bind success to the exact unmodified inputs and validated geometry, with a defined immutable handoff to later independent inspection. Fail the entire set on a later error or cancellation. Avoid retaining mutable aliases or exposing partial success. Document how to bind the selected source versions, independent renderer checks and isolated execution.
- [ ] Test both modes with complete static examples, two ordered documents, rotated crops, image and text instructions, missing or changed identities, mutation during async work, malformed last document, per-document and cumulative ceilings. Include a denial fixture for each required gate and keep failures independent of content.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Connect checked source snapshots to the later independent inspection and rasterizers.

- in_progress — Tie the complete ordered source set to checked immutable snapshots. Apply every resource, operator and geometry gate and aggregate limits before rendering.

- in_review — PR #466 at 018a17b. Hosted run 52091817360 passed. Independent review assigned. Review identity and order, exact immutable bytes, cumulative limits, cancellation and all-or-nothing checks.

- in_review — APPROVE. Hosted run 52091817360 passed. Round 1 approved. Each admitted set pins source bytes and geometry and enforces cumulative ceilings. T75 and T76 cover independent inspection and rendering.

- done — PR #466 squash-merged at ae622f7. Round 1 approved. Each admitted set pins source bytes and geometry and enforces cumulative ceilings. T75 and T76 cover independent inspection and rendering.
