# M4-T19 Encode and verify the exact PDF seal reservation

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T19-seal-reservation |
| Base | milestone/M4 |
| Depends on | T03 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Make the issuer and both PDF assembly paths agree on a single representation of a complete signature token, including delimiters and padding.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ for the reservation and tests. Document in docs/signing-reservation.md. Use decision 0028 and docs/signing-pdf.md. No package exports, PDF parsing, private key operations, CMS parsing or external dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Encode the canonical fixed-size profile from the separately validated nonempty DER bytes. Require exact capacity, uppercase ASCII hex, zero padding and delimiters. Supply an unambiguous blank reservation for authoring and keep it distinct from issuance. Use bounded, detached-safe byte snapshots with no Node-only browser dependency.
- [ ] Use platform SHA-256 on the whole serialized token. Verify the exact file slice against independently supplied issuance evidence and profile with strict length and character checks. Never infer that a receipt is authentic from an untrusted file, uploader digest, equal covered bytes or a matching certificate. Document caller checks for DER validity, file layout, certificate, authorization and trusted evidence.
- [ ] Test canonical length, exact capacity, overflow, unexpected whitespace, lowercase, padding, byte mutations, blank versus issued reservations, malformed views, bad receipt and distinct token digests for distinct synthetic byte strings. Real CMS and PDF tests follow when those integrations exist.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Agree on exact bytes for the unencrypted PDF signature token.

- in_progress — Build and verify the exact canonical PDF reservation in a browser-compatible module. Separate blank authoring from issuance and bind all 65,538 bytes.

- in_review — PR #425 at 77f0a53. Hosted run 52010395342 passed. Independent review assigned. Check token boundaries, profile, padding, safe snapshots and issuance digest.

- in_review — APPROVE. Hosted run 52010395342 passed. Round 1 approved. pdf-seal-v1 verifies the complete 65,538-byte reservation against validated DER and a trusted receipt digest.

- done — PR #425 squash-merged at 0bc3bf2. Round 1 approved. pdf-seal-v1 verifies the complete 65,538-byte reservation against validated DER and a trusted receipt digest.
