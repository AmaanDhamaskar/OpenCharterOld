# M4-T97 Encode the two sealed signer-private records for bounded storage

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T97-sealed-submission-storage-frame |
| Base | milestone/M4 |
| Depends on | T30, T69, T96 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-7 |
| Security-sensitive | yes |

## Goal

Let the private service receive and measure the two encrypted T30 records without access to signer secrets, openings or values.

## Scope

Internal platform-neutral helpers and tests in packages/signing/src/sealed/, docs/signing-submission-storage.md and proposed decision 0067. No changes to T30 or T96, public package exports, network services, storage, key handling or dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Define one unambiguous versioned storage frame for each encrypted record purpose. Include exactly the T30 fields and bind the correct record type. Validate complete lengths and owned, stable memory before allocation. Require canonical encoding and record SHA-256 over the full stored frame. Bound work by T30 and reject trailing data, other profiles and mismatched record kinds.
- [ ] Verify a pair against independent receipt facts, including the exact resource identities, kinds, lengths and digests, before handing it to T96 for authenticated opening. Ensure the server-side frame path has no dependency on plaintext processing or key material. Describe scope, immutable upload, authorization, receipt, replay and authenticated verification requirements.
- [ ] Test both real T96 records, an independent byte vector, crossed assignments and purposes, substitutions, truncation, altered length or digest, oversized and mutable inputs and fixed failures. Verify no partial release on late failure.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep the service limited to opaque, bounded authenticated ciphertext records.

- in_progress — Encode and verify bounded encrypted T96 records against independently bound receipt facts. Keep service code independent of signer secrets.

- in_review — PR #510 at 14e3726. Hosted run 52223903420 passed. Independent review assigned. Review exact pair verification, fixed lengths and digests before browser authentication.

- changes_requested — Round 1 on PR #510. Round 1 requested strict validation of own fields and independent receipt resource ID coverage.

- changes_requested — Fix 1 assigned at 14e3726. Require all exact own data fields and strict Zod schemas, retaining byte checks. Change one receipt resource ID at a time in tests.

- in_review — PR #510 at 9c516d8. Hosted run 52228427874 passed. Independent review assigned. Review strict Zod records and independent resource ID denials. The x86-64 PDFBox downloads passed on retry. See T100.

- in_review — APPROVE. Hosted run 52228427874 passed. Round 2 approved. Strict own-field checks and independent receipt identities verified. Both records remain opaque to the service.

- done — PR #510 squash-merged at 50477a8. Round 2 approved. Strict own-field checks and independent receipt identities verified. Both records remain opaque to the service.
