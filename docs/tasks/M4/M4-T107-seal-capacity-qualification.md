# M4-T107 Qualify the exact credential against the lifetime PDF reservation

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T107-seal-capacity-qualification |
| Base | milestone/M4 |
| Depends on | T19, T24, T25, T37, T46, T64, T68, T81 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Measure the qualified certificate set against T19 and T37 before an owner approves its use, including encoding changes over the admissible lifetime.

## Scope

Only the private native qualification library and its synthetic tests in packages/signing/native/, scripts/signing/ and docs/signing-capacity.md. Integrate with the existing native CMS qualification job. Reuse the pinned runtime, isolated test harness and certificate fixtures. No externally callable signer, command, production IPC, new dependency or credential storage.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept only a T24-inspected bundle eligible under T25 at the independent evaluation time with the expected exact leaf pin and fixed profile. Establish and document a conservative upper bound on the size of a T37 detached CMS for that exact set through the eligible lifetime. Account for changes in time encoding and every enclosing DER length field. Enforce the 32,768-byte cap and keep T37's exact per-operation check mandatory. Use the established OpenSSL implementation. No custom signing or verification.
- [ ] Do not accept a caller's digest for capacity qualification. Use only the fixed internal qualification input in T64. Keep any internal test signature strictly private, domain separated and unusable as a document seal. Release only the bounded capacity result. Clear temporary sensitive memory and native diagnostics on all paths. Keep fixture time injection out of production and never change the host clock.
- [ ] Run synthetic self-signed and replacement controls on native x86-64 and arm64. Compare the bound to actual T37 lengths on both sides of the UTC and GeneralizedTime transition and around applicable length changes. Test near-capacity, oversize, wrong pin, expired member, malformed input and fixed denial with no signature, digest, certificate or secret in output.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Require a bound that remains valid across the candidate's lifetime.

- todo — Use the same fixed capacity input in offline and issuer qualification.

- in_progress — Measure the lifetime CMS reservation for the exact eligible certificate set on both native targets using only the fixed internal input.

- in_review — PR #517 at aed2864. Hosted run 52249167735 passed. Independent review assigned. Lifetime reservation qualified with the fixed input. CMS receipt run 52249167730 passed.

- changes_requested — Round 1 on PR #517. Remove unsupported mutation of OpenSSL internal buffers.

- changes_requested — Fix 1 assigned at aed2864. Use only supported pinned OpenSSL cleanup APIs and prove the success and failure paths for both issuance and qualification.

- in_review — PR #517 at bea5583. Hosted run 52255017972 passed. Independent review assigned. Round 2. Verify OpenSSL setter semantics and cleanup before release under both native fixture jobs.

- in_review — APPROVE. Hosted run 52255017972 passed. Round 2 approved. Lifetime CMS size and signature and digest cleanup verified under OpenSSL 3.5.10 on both native architectures.

- done — PR #517 squash-merged at 78ac0b0. Round 2 approved. Lifetime CMS size and signature and digest cleanup verified under OpenSSL 3.5.10 on both native architectures.
