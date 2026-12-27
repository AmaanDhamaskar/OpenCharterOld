# M4-T40 Verify the complete byte range of a single PDF seal

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T40-pdf-seal-coverage |
| Base | milestone/M4 |
| Depends on | T19, T39 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Compute the exact covered bytes and reservation for a constrained candidate or completed export without trusting uploader-provided offsets.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Use T39 and T19. Add docs/signing-pdf-coverage.md. Only the constrained export layout and digests. PDF writing, CMS verification, PDFBox comparison, receipt authentication and authorizing release are separate tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Resolve the sole reachable instance signature field and signature dictionary from the catalog and form. Require the intended detached signature profile and exactly one directly serialized Contents hex token. Reject hidden, extra or ambiguous signature objects or fields. Ensure every ByteRange value is a bounded directly serialized integer and the four values describe exactly the full current file except that token including both delimiters.
- [ ] Compute the SHA-256 of the two checked covered intervals in order and retain the exact reservation location against the same bounded bytes. Keep candidate and issued expectations separate. Use T19 to require canonical blank or issued token bytes as applicable. Keep covered digest, serialized token digest and whole-file hash distinct. Explain the separate DER, padding, CMS integrity, authority, trust and issuance checks.
- [ ] Test a complete synthetic candidate and filled file, changed covered bytes, swapped contents, padding, range shifts, alternate spellings, missing, duplicated or indirect range entries, appended data and fake signatures inside stream data. Include malformed catalog and form relationships, extra unreachable signatures and disagreement with independently measured spans.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Require exact whole-file coverage around the T19 reservation.

- in_progress — Verify exact complete ByteRange and reservation boundaries. When testing stream spans, require the empty span to exist in the T39 regression as well. Keep independent CMS and trust checks separate.

- in_review — PR #435 at 0e3f4af. Hosted run 52031008522 passed. Independent review assigned. Check signature resolution, exact current-file coverage and separate hash measurements.

- in_review — APPROVE. Hosted run 52031008522 passed. Round 1 approved. One current-file seal with exact byte coverage, separate token and whole-file hashes. CMS and trust checks remain separate.

- done — PR #435 squash-merged at bf2e823. Round 1 approved. One current-file seal with exact byte coverage, separate token and whole-file hashes. CMS and trust checks remain separate.
