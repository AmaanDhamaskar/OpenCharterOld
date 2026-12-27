# M4-T74 Qualify an offline Linux runtime for standard PDF rendering

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T74-pdf-renderer-runtime |
| Base | milestone/M4 |
| Depends on | T73 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Exercise the actual worker prerequisites in a pinned disposable Linux environment before processing any user document.

## Scope

Only the T73 workflow, scripts/signing/ runtime image recipes and synthetic checks, docs/signing-renderer-runtime.md and proposed decision 0051. Follow ADR 0028 and docs/converter-sandbox.md. Use only synthetic fixtures. Carry the T73 advisory forward to T82 before any release or processing of user documents. Exclude RNG2Schtrn.xsl and XSD2Schtrn.xsl from any distributable layer unless documented permission is established. Keep synthetic images private and unpushed. No image push, live worker, host policy changes or credentials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Build from a verified immutable Linux base for native glibc hosts. Pin patched distribution Poppler utilities, font and fontconfig inputs and real qpdf CLI plus the T73 Python environment. Inventory provenance, notices and licensing. Reproduce the required standard-font mapping without user or network fonts. Record the supported profile and architecture evidence. Keep deployer security updates documented.
- [ ] Run the verified tools in an offline test container without elevated capabilities or writable runtime, with non-root identity, bounded private scratch, process, memory, CPU, time and output limits and no checkout, host service or secret mounts. Use only synthetic PDFs. Exercise qpdf --check, pikepdf and pdftoppm at T48 resolution, verify the expected raster on static text and image controls and require fixed failures on warnings, missing tools or fonts and failed limits.
- [ ] Record what the environment proves and the remaining separate deployment isolation checks, including unprivileged namespaces, seccomp, process cleanup and network denial. Do not relax isolation to make a test pass.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Exercise pinned renderer tools on offline synthetic controls.

- todo — Exercise pinned tools offline on synthetic fixtures only. T82 tracks the Pillow advisory before any real inputs.

- todo — Record the lxml exclusions from T73. Keep the T82 Pillow release gate.

- in_progress — Qualify the offline synthetic renderer on both architectures. Keep T73 supply and release restrictions.

- in_review — PR #472 at 96239da. Hosted run 52112183519 passed. Independent review assigned. Verify immutable Linux inputs and offline raster and failure controls on both architectures in run 52112183457.

- changes_requested — Round 1 on PR #472. The copied qpdf archive needs a complete native inventory and notices. Text checks can miss a wrong glyph.

- changes_requested — Fix 1 assigned at 96239da. Verify exact bundled components and retain upstream notices. Check expected synthetic glyphs and reject a deliberately incorrect raster.

- in_review — PR #472 at 8a73524. Hosted run 52117237632 passed. Independent review assigned. Round 2 checks the qpdf and Ubuntu notices and the exact Base 14 masks on both architectures in run 52117237605.

- in_review — APPROVE. Hosted run 52117237632 passed. Round 2 approved. Native inspector run 52117237605 passed after an arm64 retry. Exact glyph controls and all nine Ubuntu library notices verified. Synthetic checks only.

- done — PR #472 squash-merged at a8ebb8b. Round 2 approved. Native inspector run 52117237605 passed after an arm64 retry. Exact glyph controls and all nine Ubuntu library notices verified. Synthetic checks only.
