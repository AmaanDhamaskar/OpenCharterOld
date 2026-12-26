# M4-T07 Protect standard envelope contents by resource and purpose

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T07-standard-payloads |
| Base | milestone/M4 |
| Depends on | T05 |
| Requirements | SIG-4, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Apply the shared authenticated payload cipher to bounded standard envelope data under the envelope key. Preserve the distinction between document content and recipient or audit metadata.

## Scope

Internal packages/signing/src/envelope-payloads.ts, tests, docs/signing-payloads.md and a dedicated decision record 0031 if additional cryptographic choices are needed. Use the existing payload cipher and T05 conventions. No exports, key persistence, browser code or schema changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind format and key version, tenant and envelope GUIDs, immutable review revision GUID, exact resource GUID and purpose to the ciphertext. Cover input PDF, entered fields, sealed PDF output for standard envelopes, certificate and private metadata with distinct contexts. Reject sealed envelope content in this standard-only helper. Routing metadata for sealed delivery will have its own key boundary. Apply conservative per-purpose byte limits, including an 8 MiB source limit and a maximum 24 MiB for a completed standard PDF.
- [ ] Strictly validate context and bytes, enforce documented bounds before allocation, and return safe errors. Test wrong resource, purpose, version, key, company, envelope, malformed byte views, tampering, replay to a different revision and interchange with Agent and Vault payloads. Verify exact binary round trips for synthetic fixtures.
- [ ] Document the format, per-purpose limits, key ownership and clearing. Reuse the shared cipher without altering existing ciphertext formats.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use T05 keys for standard payload protection.

- todo — Use the immutable revision GUID and separate key version. Keep sealed routing metadata in a separate boundary.

- in_progress — Protect bounded standard content under the envelope key. Preserve distinct resource contexts, limits, byte checks and private errors. Record ADR 0031.

- in_review — PR #408 at 31a05fd. Hosted run 51969409062 passed. Independent review assigned. Verify five standard purposes, byte limits, context authentication and mode isolation.

- in_review — APPROVE. Hosted run 51969409062 passed. Round 1 approved. Standard encryption binds five purposes to exact company, envelope, review, resource and key version.

- done — PR #408 squash-merged at 3b8dcb2. Round 1 approved. Standard encryption binds five purposes to exact company, envelope, review, resource and key version.
