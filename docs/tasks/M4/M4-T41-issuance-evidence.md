# M4-T41 Match a verified PDF to the authorized document issuance

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T41-issuance-evidence |
| Base | milestone/M4 |
| Depends on | T19, T11, T40, T58 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Prevent substitution of a different document or a different seal over the same document when opening a completed export.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Only a closed Zod evidence comparison module with tests and docs/signing-issuance-evidence.md. Follow 0033. Consume independently authenticated export selection, receipt and completion projections, plus locally verified file facts. No parser or cryptographic verifier implementation, grants, storage or release.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind company, envelope, exact review, finalization, ordered slot, document identity, manifest, fixed profile, pinned leaf fingerprint and released artifact version to the selected export and issuance evidence. For sealed exports also bind the receipt and exact ciphertext version and resource context. Compare the locally measured covered-byte, serialized token and whole-file SHA-256 values to their respective records.
- [ ] Use strict, bounded, immutable snapshots and fixed errors. Never infer receipt authenticity or trust from the file, uploader or matching hashes. Require all independent inputs. Explain the upstream live grant, audit, decryption, certificate verification, layout and authenticated transport requirements and the separate offline trust result.
- [ ] Test standard and sealed controls, historical pins after rotation, every binding mismatch, swapped slots and envelopes, omitted evidence, and two different synthetic T19 tokens with identical covered bytes and leaf. Supplying an updated whole-file hash must never override a token mismatch. Generate both controls from the same T54 candidate using T58, and use T40 measurements. Cryptographic and independent reader verification follow in integration.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check all scoped receipt bindings separately from CMS integrity.

- todo — Exercise receipt comparisons with two distinct tokens embedded in one frozen candidate.

- in_progress — Compare the exact T40 measurements with independent release and issuance records. Use two T58 tokens from the same T54 candidate.

- in_review — PR #470 at 0798138. Hosted run 52104968498 passed. Independent review assigned. Check the three measured digests against the independent authorized projections in both modes.

- changes_requested — Round 1 on PR #470. Mode tests reject malformed evidence before reaching the mode comparisons.

- changes_requested — Fix 1 assigned at 0798138. Individually swap schema-valid sealed receipts, completion and local facts into an otherwise identical standard case. Exercise both complete controls.

- in_review — PR #470 at 5f8f3d8. Hosted run 52109548426 passed. Independent review assigned. Round 2 checks three individually valid substitutions against both complete controls.

- in_review — APPROVE. Hosted run 52109548426 passed. Round 2 approved. Exact issuance comparison rejects substitutions across modes and different tokens with identical coverage and leaf. T81 adds real CMS checks.

- done — PR #470 squash-merged at c43c618. Round 2 approved. Exact issuance comparison rejects substitutions across modes and different tokens with identical coverage and leaf. T81 adds real CMS checks.
