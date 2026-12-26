# M4-T24 Check the structure of a protected certificate bundle

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T24-bundle-inspection |
| Base | milestone/M4 |
| Depends on | T23 |
| Requirements | SIG-6 |
| Security-sensitive | yes |

## Goal

Reject ambiguous or unsupported PKCS#12 containers before selecting the key.

## Scope

Use packages/signing/native/, focused tests under scripts/signing/, the signing job in .github/workflows/verify.yml and docs/signing-certificates.md. Follow decision 0028, docs/signing-pdf.md and T18. Keep existing checks intact. Use disposable synthetic material only. No issuer endpoint, application configuration changes, network at runtime, uploads, live credentials or test artifacts. Internal libcrypto routines only. Leave certificate policy, chain evaluation and activation to later tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the pinned public OpenSSL APIs. Bound bytes, work factors and accepted algorithms before costly operations. Accept one complete integrity-protected bundle and authenticate its MAC. Enumerate supported authenticated safes and bags with finite counts before PKCS12_parse. Require exactly one protected private key and one matching leaf. Reject ambiguous, nested, unknown, trailing and extra key material. Define a conservative supported subset for operator replacements.
- [ ] Use fixed private failures, no secrets in diagnostics, bounded memory and cleanup of owned sensitive buffers and OpenSSL resources. Document remaining resource isolation and key policy checks before use.
- [ ] Run positive setup and independently prepared replacement controls, incorrect password, altered MAC, bad encoding, oversized input, unsafe work factors, multiple keys, ambiguous leaf and unsupported safe controls in the hosted signing job.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Authenticate and inspect the complete bundle before key selection.

- in_progress — Validate the bundle structure and bounded protection profile before selecting a key. Reuse the pinned runtime and setup controls. Record new cryptographic choices in ADR 0040.

- in_review — PR #420 at dbc183a. Hosted run 51996856664 passed. Independent review assigned. Review the bounded profile, complete structural checks, memory handling and pinned library integration. Rerun signing and workspace.

- changes_requested — Round 1 on PR #420. Constrain RSA algorithm parameters and bound the supported key structure before importing replacements.

- changes_requested — Fix 1 assigned at dbc183a. Address both findings. Use the conservative two-prime format and explicit parameter and size limits before import. Keep cryptographic operations in OpenSSL and add hosted regression coverage.

- in_review — PR #420 at 126e0bb. Hosted run 52000904390 passed. Independent review assigned. Verify the restricted key format, pre-import validation, controls and the full bundle inspection path.

- in_review — APPROVE. Hosted run 52000904390 passed. Round 2 approved. Check the bounded protected bundle before import. Certificate policy and authorized activation remain separate.

- done — PR #420 squash-merged at 14c0466. Round 2 approved. Check the bounded protected bundle before import. Certificate policy and authorized activation remain separate.
