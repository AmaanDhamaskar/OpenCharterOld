# M4-T222 Project the reviewed notice for one eligible signer or viewer

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T222-signing-guest-notice |
| Base | milestone/M4 |
| Depends on | T16, T77, T78, T79, T116, T120, T189, T192, T206 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Derive a bounded guest display from the exact locked review, verified assignment and committed stage before permitting any document request.

## Scope

Internal TypeScript and synthetic tests in packages/signing/src/ and docs/signing-guest-notice.md. Reuse the reviewed assignment, commitment and stage validators. No public exports, dependencies, credential handling, authorization, database changes, route or UI changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Verify the immutable review against the independent stored commitment and T116 history. Match the independently verified session scope to the exact tenant, revision, assignment, purpose and current eligible stage. Resolve all supported policy versions and require the exact reviewed expiry at full precision and a current trusted time.
- [ ] Produce the minimum immutable display projection for standard signing, sealed signing and secure send. Follow docs/signing.md and T77 for the exact logged-access and private evidence wording, retention period, holds and audience. Include purpose, expiry and only the recipient’s ordered document permissions using safe ordinal labels. Explain sealed custody and visible marks. Keep viewer-only output free of signing actions. No identifying contact information, evidence, artifacts, source IDs, verifiers, digests or unrelated assignments in browser data.
- [ ] Check genuine two-director reviews, partially overlapping grants, serial and parallel progress, viewer restrictions, policy substitutions, precision boundaries, missing and crossed bindings, malformed and mutable inputs. Use fixed failures. Document the separate T192 proof, live T206 authority, audited commit, explicit consent and release gates required by the integrating service.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prepare only the exact reviewed access and consent disclosures for a single eligible guest.

- in_progress — Derive the T77 notice for one eligible assignment and check the exact T79 commitment and T116 progress.

- in_review — PR #620 at ccb0378. Hosted run 52781582566 passed. Independent review assigned. Check exact eligibility, scope, reviewed wording and recipient-specific document grants.

- in_review — APPROVE. Round 1 on PR #620. Round 1 approved. Only the recipient’s reviewed notices and grants are projected. T225 will bind them to committed release.

- done — PR #620 squash-merged at 9fbf98d. Round 1 approved. Only the recipient’s reviewed notices and grants are projected. T225 will bind them to committed release.
