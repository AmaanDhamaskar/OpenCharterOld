# M4-T62 Resolve the seal independently with PDFBox

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T62-pdfbox-coverage |
| Base | milestone/M4 |
| Depends on | T57, T40, T54 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Use an independent reader to check the final file against the validated serialized layout before trusting a PDF export.

## Scope

Only the isolated keyless reader under packages/signing/native/ and scripts/signing/ harness, existing PDFBox qualification job, and docs/signing-pdfbox-coverage.md. Follow 0028, 0045 and docs/signing-pdf.md. No production launcher, secret material, external services, signing, trust verdict or browser code.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use pinned PDFBox with strict parsing, bounded binary input and a narrow private result. Check the catalog, sole reachable signature field, its signature dictionary and exact generation-zero object identities. Enforce the fixed profile and four exact safe integers covering the entire file except the reservation. Reject warnings, parser repair, unsupported revisions and missing or contradictory resolution. Document what is separately enforced by T40.
- [ ] Compare PDSignature contents and exact byte range against the actual reservation boundaries, token and covered bytes. Distinguish a blank candidate from a filled file. Require agreement with the independently supplied T40 facts for that same snapshot, including digests. Keep actual DER validation, CMS verification and receipt checks mandatory and separate.
- [ ] Exercise the pinned runtime in CI on bounded synthetic fixtures, including changed object references, extra fields, malformed ranges, inconsistent token bytes and trailing data. Use keyless bounded pipes, fixed diagnostics and cleanup on all exits. Test bad input and no data in diagnostics. Reserve real T54 and T58 cross-reader comparison for T63.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check authoring results with an independent strict parser before CMS verification.

- in_progress — Use the dedicated T57 job to test PDFBox strict resolution, exact byte range and agreement with expected T40 facts on bounded synthetic fixtures.

- in_review — PR #456 at 4c5dfdd. Hosted run 52071031691 passed. Independent review assigned. Review PDFBox coverage, object identities, parser warnings, exact spans and limited private IPC against T40 facts.

- in_review — APPROVE. Hosted run 52071031691 passed. Round 1 approved. PDFBox checks object identity, complete coverage, token bytes and all three digests. T63 connects actual writer output.

- done — PR #456 squash-merged at 0e0cc86. Round 1 approved. PDFBox checks object identity, complete coverage, token bytes and all three digests. T63 connects actual writer output.
