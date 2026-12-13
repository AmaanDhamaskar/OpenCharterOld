# M1-T02 Authenticated encryption for document versions and derivatives

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T02-vault-crypto |
| Base | milestone/M1 |
| Depends on | none |
| Requirements | REC-3, REC-4, ADM-2, SIG-4 |
| Security-sensitive | yes |

## Goal

Provide the worker with a shared document encryption API in the existing signing package.

## Scope

packages/signing and docs/decisions/0008-document-encryption.md only. Use Node crypto, existing Zod and M0 company-key APIs. Do not add database code, provider dependencies or any custom cryptographic primitive.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Export typed seal and open helpers using standard key derivation with domain separation and AES-256-GCM. Authenticate tenant, document ID, version UUID and purpose including original, PDF, text and suggestions. Use random per-seal nonces and a versioned JSON-safe envelope. Keep API server-only.
- [ ] Round-trip binary and multilingual content. Deny wrong company, document, version, purpose or key, malformed input, tampering, unsupported versions and unsafe sizes. Use safe errors without exposing sensitive material. Record encoding, derivation and key lifecycle.
- [ ] Use random ephemeral keys in tests. Preserve M0 API and all existing tests.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment.

- in_progress — Executor assigned the signing package API for document encryption and its decision record.

- in_review — PR #22 at c7daebb. Fresh security reviewer assigned after the serialized 270-test run passed. Verify envelope and context binding with the T01 format.

- changes_requested — Round 1. Native byte-span validation needs a fixed-length view for key and payload checks. First fix executor assigned. Keep the T01 wire format.

- in_review — PR #22 at 6da54e4. Fresh reviewer assigned to verify the fixed-length views and unchanged storage contract. Check the M0 key wrapper separately.

- in_review — APPROVE. Hosted run 49043228089 passed. Seven compatible storage round trips passed. Two unrelated local timeouts cleared on an unchanged rerun of all 274 tests.

- done — PR #22 squash-merged. Round 2 verified native byte lengths, including the 8 MiB boundary. T27 tracks the existing key wrapper.
