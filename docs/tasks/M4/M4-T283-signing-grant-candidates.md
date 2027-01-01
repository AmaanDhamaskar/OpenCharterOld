# M4-T283 Stage and independently check the exact signed grant PDFs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T283-signing-grant-candidates |
| Base | milestone/M4 |
| Depends on | T218, T219, T220, T223, T236, T237, T278, T279 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Carry T279's verified instrument fields through candidate writing, independent readback and a complete private set for a posted or pending grant.

## Scope

Private grant helpers and the standard candidate, readback and set pipeline in packages/signing/src/pdf/, their tests and docs/signing-grants-handoff.md. Keep the v1 entry points closed to v2 grants. No public exports, migrations, credential access, certificate use, publication or Equity writes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use a distinct private grant path through the existing T219, T220 and T223 checks. Require T278 and T279 against the exact independently selected v2 origin and frozen review, checkpoint and receipt set. Match tenant, revision, signature evidence, source and version, slot and complete assignment. Derive the grant field binding independently at each drawing and readback from the authenticated records. Deny a caller digest alone, unlinked inputs, mixed origins, sealed mode and unsupported purposes.
- [ ] Keep one-use T279 job custody and independently reopened T71 renditions. Bind the checked grant field set, exact ordered candidate slots, coverage, pixels, active attempt, eligible runtime, lifetime and cancellation to the original whole-set lease for later grant manifest verification. Preserve working memory, render, time and disposal limits, including after errors. Reuse v1 internals without widening the accepted input at public or legacy boundaries.
- [ ] Test actual synthetic posted and pending candidate sets, signed instrument with separate corporate consent, wrong version and missing instrument signature, substituted valid wrapper at readback, crossed attempt, invalidated lease and failure at the second slot. Require exact marks and no partial set. Keep existing v1 coverage and document the remaining manifest and current authority checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Extend checked standard candidate preparation to the separately authenticated grant profiles.

- in_progress — Check both grant profiles at write and readback using the T279 binding and the existing standard set limits and verified lease.

- in_review — PR #673 at c3e126c. Hosted run 53199521531 passed. Independent review assigned. Check live lease ownership, separate v1 and grant candidates, instrument field evidence and complete set readback.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #673. Long grant identifiers can exceed the working memory reserved before encoding the review.

- changes_requested — Fix 1 assigned at c3e126c. Reserve review and encoding working memory before T278 in both phases. Prove a tight budget denies long identifiers before allocation.

- in_review — PR #673 at 7c14dd5. Hosted run 53207535931 passed. Independent review assigned. Round 2 checks review memory reservation before writing and independent readback with long identifiers.

- in_review — APPROVE. Round 2 on PR #673. Round 2 approved. Both grant profiles pass independent candidate and field readback with memory reserved before T278 in each phase. Independent rerun 164777232787 passed.

- done — PR #673 squash-merged at eb4ad3c. Round 2 approved. Both grant profiles pass independent candidate and field readback with memory reserved before T278 in each phase. Independent rerun 164777232787 passed.
