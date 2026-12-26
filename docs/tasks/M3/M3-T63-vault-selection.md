# M3-T63 Verify workspace and version before opening vault evidence

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T63-vault-selection |
| Base | milestone/M3 |
| Depends on | T17, T24 |
| Requirements | AG-2, AG-6, ROLE-4, ROLE-5, REC-4 |
| Security-sensitive | yes |

## Goal

Restrict agent vault candidate and page access to a single verified current workspace and a small set of exact current versions.

## Scope

Internal apps/worker/src/agent/readers/vault-selection modules and docs/agent-vault-selection.md. Implement the T24 access check and authorized source selection using existing database interfaces. No page text, decryption, schema change or company-wide content search.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the current actor session with exact company and grant checks. Verify the T02 read permission, RLS-scoped workspace, privilege and exact immutable version, current head and readiness for each selected source. Exclude sealed records. Never infer access from the uploader, a model ID, a broader grant or a company-wide hit. Recheck around asynchronous reads.
- [ ] Bound candidate work and retain correct continuation and partial coverage for T24. Support independent verification of requested pages before opening any content and on return. Exercise trusted HTTP shapes, changes of authority, document advances, foreign workspace, partial windows, privilege, cancellation and malformed replies. Document the private integration for T64.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T24 requires the authoritative workspace before the audited content read. Company-wide search on its own cannot provide that guarantee.

- in_progress — Verify the original grant and current document versions in the selected workspace before any vault content read. Keep the T24 two-document bound including continuation.

- in_review — PR #277 at ddc98a0. Hosted run 49704214686 passed. Independent review assigned. Check the exact PostgREST projection and workspace and version invariants. Revisit seal exclusions before enabling M4 envelopes.

- in_review — APPROVE. Hosted run 49704214686 passed. Round 1 approved. RLS metadata and version checks cover a two-document window. Verify the full PostgREST projection in the T43 integrated browser path. M4 must exclude sealed versions explicitly when introducing seals.

- done — PR #277 squash-merged at c7c197a. Round 1 approved. RLS metadata and version checks cover a two-document window. Verify the full PostgREST projection in the T43 integrated browser path. M4 must exclude sealed versions explicitly when introducing seals.
