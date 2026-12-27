# M4-T59 Account for source page resources and every stream

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T59-pdf-source-resources |
| Base | milestone/M4 |
| Depends on | T47, T49, T50 |
| Requirements | SIG-1, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Map each static source page to the exact content streams, font names and image identities it may draw. Reject unsupported resources before rendering.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Only resource mapping and byte accounting in the source subset plus docs/signing-pdf-resources.md. Consume T47 pages and T49 structural checks. Use T50 to check decoded sizes. Content operators and rendering are separate tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Resolve effective and inherited resources with a positive profile, including unreferenced entries and overridden resource dictionaries. Bind each page to its ordered Contents and exact resources. Bound references, shared-object reuse and cumulative work. Reject unresolved, orphaned or incompatible stream roles, recursion and ambiguous aliases. Permit shared static resources when their roles agree.
- [ ] Cover at least opaque 8-bit DeviceRGB images, empty pages and a small documented static text subset using standard fonts with an explicit encoding policy. Use T29 raster limits and validate dimensions, sample lengths, colour space, supported keys and all permitted resource subtypes. Reject embedded code, external references, masks, forms, other unsupported resources and image budget overflow before rendering. Distinguish input profile restrictions from requirements for fixed packaged renderer assets.
- [ ] Exercise actual synthetic PDFs through T39, T47, T49 and T50. Include shared images, inheritance, page-local name reuse, valid text resources, unexpected keys, missing and orphaned streams, cycles, content used as an image, contradictory lengths and aggregate limits. Prove fixed diagnostics and document the remaining operator and renderer gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Classify source resources before accepting any page drawing commands.

- in_progress — Resolve page content, images and fonts from the exact validated layout and admitted streams. Reject conflicting roles and bound cumulative work.

- in_review — PR #460 at 1ff0699. Hosted run 52082062940 passed. Independent review assigned. Check all stream roles, overridden resources, image and shared page accounting, supported fonts and fixed failures.

- in_review — APPROVE. Hosted run 52082062940 passed. Round 1 approved. All streams mapped to supported roles with bounded image, content and page work. T60 checks drawing commands.

- done — PR #460 squash-merged at 50c9eb1. Round 1 approved. All streams mapped to supported roles with bounded image, content and page work. T60 checks drawing commands.
