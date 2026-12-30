# M4-T232 Verify real seals on the checked two-director standard set

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T232-signing-standard-export-proof |
| Base | milestone/M4 |
| Depends on | T37, T40, T41, T46, T58, T62, T63, T81, T218, T219, T220, T223 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Prove that the marked PDFs from a synthetic two-director review survive the existing private issuance, encrypted storage and independent export checks on both native targets.

## Scope

Extend only the disposable T81 qualification in scripts/signing/, packages/signing/src/pdf/ test support and docs/signing-cms.md. Keep the current T81 cases. No runtime issuer, arbitrary signing service, new dependencies, public API, storage service, user inputs or changes to production verification or release gates.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Run T223 itself with the existing synthetic checked two-director, two-document fixture. Keep the independent fixture renderer observation explicit. Under the original revocable handoff accept every exact slot in order, check its T40 coverage against the frozen evidence and pass only the authorized digest and necessary synthetic control facts to the existing isolated issuer. Preserve the same frozen review, checked signatures, attempt, checkpoint, source versions, slot and manifest through the test.
- [ ] Use the real T37 synthetic seal for each exact candidate, T19 and T58 embedding, and standard per-envelope encryption and authenticated reopen with the exact sealed-pdf resource. Check T40, T62, actual detached CMS verification, leaf binding and T41 receipt agreement on the recovered marked exports. Reject crossed slot evidence, altered bytes, wrong encrypted context and incomplete sets. Keep issuer material separate from the PDF and verifier. Preserve T46 protections, bounded private channels, cleanup, no uploads and fixed diagnostics.
- [ ] Run the exact synthetic test under the existing CMS qualification on both native architectures. Document the command and results boundary, distinguishing the fixture observations and simulated authorized records from required independent production rendering, durable decisions, publication and certificate trust. Preserve the writer, Spleen and runtime notices.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Run the real independent PDF and seal checks on the two marked standard slots used in the exit test.

- in_progress — Verify encrypted standard exports from both T223 marked PDFs with T81 disposable CMS and independent PDFBox checks.

- in_review — PR #630 at 72222b0. Hosted run 52838988411 passed. Independent review assigned. Verify disposable two-director T223 standard exports with T37 CMS and T62 PDFBox checks.

- in_review — APPROVE. Round 1 on PR #630. Round 1 approved. Both synthetic T223 marked exports passed real T37 CMS, encrypted reopen and independent PDFBox checks on both native targets. Production issuance remains gated.

- done — PR #630 squash-merged at 5147c01. Round 1 approved. Both synthetic T223 marked exports passed real T37 CMS, encrypted reopen and independent PDFBox checks on both native targets. Production issuance remains gated.
