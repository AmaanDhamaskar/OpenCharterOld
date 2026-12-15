# M2-T117 Assemble a validated OCF download for one authorized ledger revision

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T117-ocf-download-archive |
| Base | milestone/M2 |
| Depends on | T12, T13, T76, T82 |
| Requirements | EQ-1, EQ-2, REC-8, REC-9 |
| Security-sensitive | yes |

## Goal

Prepare a portable single-file OCF download within the T76 server callback. The exporter uses the checked T13 package bytes without changing their names, manifest context or contents.

## Scope

New server-only apps/web/lib/equity OCF archive preparation modules, their tests and docs/ocf-download-archive.md. Use existing package exports and built-in APIs. No browser route, package API changes, credentials, storage, networking, general archive reader or third-party service.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept only a bound OCF export snapshot and receipt from the T76 callback plus explicit export dates. Check revision, company and format. Preserve the original manifest metadata for a first import, retain comments after a native append, and supply whole-second UTC generation dates where required. Encode and revalidate through T13. Put all returned files in a bounded standard uncompressed ZIP with flat safe names, exact lengths, checksums and deterministic bytes. Keep the deadline and cancellation active. Do not release data or mark an audit successful.
- [ ] Use independently read archive entries to check filenames, checksums, order and exact bytes through T12 import. Test Lumen, native input, later additions, missing issuer, malformed context, limits, filename safety, cancellation, wrong receipt and safe diagnostics. Document T31 ordering and confirmation under T76.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate portable OCF assembly from the T31 protected response, CSV export and browser tests.

- in_progress — Assigned deterministic OCF download assembly and an independent ZIP round trip. Preserve the T76 final grant check and leave delivery to T31.

- in_review — PR #192 at 78cc0cc. Hosted run 49498234046 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49498234046 passed. Validated exact Lumen ZIP bytes, filenames, checksums and T12 re-import. T31 must await final T76 confirmation before releasing bytes.

- done — PR #192 squash-merged at c6f028f. Validated exact Lumen ZIP bytes, filenames, checksums and T12 re-import. T31 must await final T76 confirmation before releasing bytes.
