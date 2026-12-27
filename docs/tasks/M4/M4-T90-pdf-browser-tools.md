# M4-T90 Qualify the local PDF.js assets for sealed browser rendering

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T90-pdf-browser-tools |
| Base | milestone/M4 |
| Depends on | T03, T11, T53, T61 |
| Requirements | SIG-1, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Identify the exact distribution inputs for a matched parser, renderer and display adapter without shipping a stock fallback.

## Scope

Only packages/signing/package.json, pnpm-lock.yaml, focused development checks under packages/signing/src/pdf/ or scripts/signing/ and the named documentation. Use Node 24.23.0 and the repository pnpm. T53's temporary read-only resolution pattern is allowed on the task branch with a fixed public npm registry, no lifecycle scripts, no credential persistence, no uploads and only bounded public package metadata output. Remove the temporary job before review. No edits to unrelated pins, exports, app code, shipped bundles or CI licence and age gates. Add docs/signing-pdfjs.md and proposed decision 0061. Follow ADR 0028 and docs/signing-pdf.md. No loading user PDFs or making live browser requests.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use official release and advisory information. Verify version, supported engines, scripts, exact registry integrity, transitive and optional packages, third-party notices, source and redistribution obligations and release-age policy. Record licence details in the PR. If the ADR pin no longer fits, identify a compatible supported stable alternative and record the rationale. Block production use until the packaged browser tests pass.
- [ ] Qualify the pinned pdfjs-dist development input or a reproducible equivalent from the same tagged release. Include the optional native canvas packages, font data, CMaps and Wasm in the inventory. Identify the minimal browser assets and compare the actual distribution to the required native worker paths. Never include an unqualified binary or remote loader. Keep production paths disabled.
- [ ] Exercise reproducible checks of the exact bytes and versions used as patch inputs. Reject changed, missing and mixed assets. Identify how to apply and verify the required parser probe and renderer safeguards against these inputs, including no fallback and no URL fetch. Document the offline build, deployment notices and subsequent interactive browser tests.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify exact local PDF.js assets before implementing either native worker handshake.

- in_progress — Qualify local PDF.js inputs and mandatory worker safeguards. Keep browser deployment disabled until the packaged checks pass.

- in_review — PR #491 at af18072. Hosted run 52172086947 passed. Independent review assigned. Both CMS jobs passed in run 52172086935. Review the exact development inputs and licence inventory.

- in_review — APPROVE. Hosted run 52172086947 passed. Round 1 approved. PDF.js 6.5.438 assets verified. Sealed rendering requires the patched offline browser and both worker checks.

- done — PR #491 squash-merged at cc39ea4. Round 1 approved. PDF.js 6.5.438 assets verified. Sealed rendering requires the patched offline browser and both worker checks.
