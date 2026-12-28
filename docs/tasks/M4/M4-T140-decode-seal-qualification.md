# M4-T140 Verify native qualification reports before comparing staged seal evidence

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T140-decode-seal-qualification |
| Base | milestone/M4 |
| Depends on | T64, T103, T105, T106, T107, T108 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Read an authenticated T108 report in the private control process. Check the exact independently retained evidence before projecting any fields for confirmation or issuer comparison.

## Scope

Private TypeScript and tests in packages/signing/src/activation/ and docs/signing-qualification-report.md. Use T103, Node 24 built-ins and approved dependencies only. No new public exports, changes to the native format, CLI, credential access, issuer calls, storage, configuration or production activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bound and snapshot the input once before decoding. Require the independently supplied report commitment and runtime and policy identity pins for the qualified profile. Check every field, profile, domain, integer, exact length and EOF of version 1. Enforce all path bounds, order, distinctness, activation time and inclusive start and exclusive end. Recompute the exact T103 frame digest, leaf pin and canonical RSA public key identity and compare exact DER and validity observations for every certificate with the platform X.509 implementation. No payloads, locators, private diagnostics or raw DER in the returned projection.
- [ ] Provide an immutable checked result with the T103 candidate fields, ordered windows and capacity for T106. A separate comparison of checked retained and fresh reports must require the exact same candidate including bound, runtime and policy. Preserve the original report digest and the two distinct times and digests. Do not infer custody, freshness, revocation status, policy qualification, owner approval or authority from this check. Keep comparison of the independent bundle hash and the issuer’s authenticated time and attempt explicit at the caller boundary.
- [ ] Test independent synthetic encoding including an actual certificate path and self-signed leaf, signed pre-epoch times and exact endpoint behavior. Cover crossed certificates and duplicated paths, inconsistent times or key identities under a recomputed digest, changed bundle, changed time, reordered or missing entries, malformed frames and bounds, unknown policies, input mutation and fixed failure behavior. Document the exact interfaces, trusted input sources and remaining native interoperation test.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Connect the private native report to the owner and issuer process checks. Keep revocation evidence separate.

- in_progress — Verify authenticated T108 qualification reports and compare a fresh report to the retained original. Preserve the issuer controls.

- in_review — PR #524 at 49c394b. Hosted run 52277720962 passed. Independent review assigned. Confirm the retained and fresh commitments, time evidence and path checks before T143.

- changes_requested — Round 1 on PR #524. Require T25 canonical distinguished name comparisons, including competing issuers and equivalent self-issued names.

- changes_requested — Fix 1 assigned at 49c394b. Fix 1. Use the pinned platform behavior to align name comparison with T25. Keep X.509 signature and chain checks and add the two regression cases.

- in_review — PR #524 at 8b1d1e7. Hosted run 52283593002 passed. Independent review assigned. Fix 1. Verify equivalent and competing issuer names under the pinned profile.

- in_review — APPROVE. Hosted run 52283593002 passed. Round 2 approved. Canonical certificate name and issuer comparisons verified. T143 covers native interoperation.

- done — PR #524 squash-merged at 24ec656. Round 2 approved. Canonical certificate name and issuer comparisons verified. T143 covers native interoperation.
