# M4-T37 Qualify detached seals with the pinned certificate and digest

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T37-cms-qualification |
| Base | milestone/M4 |
| Depends on | T19, T25 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Establish that the selected certificate and chain fit the seal profile and that the pinned runtime signs the exact precomputed digest with the specified detached CMS attributes.

## Scope

Internal packages/signing/native/ library, disposable synthetic qualification harness in scripts/signing/, signing job in .github/workflows/verify.yml and docs/signing-cms.md. Use T18, T24 and T25. Follow 0028 and docs/signing-pdf.md. No callable production issuer, general signing command, secret provider, RPC, activation or document access. Keep test-only issuance restricted to ephemeral fixtures.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the qualified libcrypto APIs and approved leaf, key and chain policy. Require a matching independently pinned fingerprint, exact binary SHA-256 digest and fixed profile. Produce detached binary DER with one signer, SHA-256 messageDigest and SigningCertificateV2. Enforce 32 KiB capacity including the chain. Return no partial output or native diagnostics. Clean up all owned resources.
- [ ] Exercise self-signed and replacement material in the hosted signing job. Independently verify against the original synthetic content in a separate keyless process, inspect attributes, and reject a changed message, mismatched pin, invalid input and oversize output. Keep secrets, input and digests out of arguments, logs, environment, artifacts and path names. Maintain earlier checks.
- [ ] Document size qualification, fingerprint, custody, cleanup and the later worker requirements for locked authority, approved manifest, slot binding, exact T19 token evidence, retry fencing and isolation. A successful qualification never activates a certificate or authorizes document issuance.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify the CMS operation before exposing a private worker boundary.

- in_progress — Qualify the private CMS profile against T25 and T19 using synthetic certificates and a separate keyless verification process. No production signing path.

- in_review — PR #431 at 4031df3. Hosted run 52024153542 passed. Independent review assigned. Verify the detached seal profile, size rejection, keyless controls and private input handling.

- changes_requested — Round 1 on PR #431. Private fixture diagnostics and collector-aware crash containment need explicit controls.

- changes_requested — Fix 1 assigned at 4031df3. Keep diagnostics private. Add synthetic sentinel and collector tests covering fixture and verifier processes, using T23 protection before any sensitive input.

- in_review — PR #431 at 183ac09. Hosted run 52028838991 passed. Independent review assigned. Check diagnostic and core collector protections with independent signing and workspace reruns.

- in_review — APPROVE. Hosted run 52028838991 passed. Round 2 approved. Detached CMS qualification passed with private diagnostics and crash protection. Production authorization remains separate.

- done — PR #431 squash-merged at 55a4836. Round 2 approved. Detached CMS qualification passed with private diagnostics and crash protection. Production authorization remains separate.
