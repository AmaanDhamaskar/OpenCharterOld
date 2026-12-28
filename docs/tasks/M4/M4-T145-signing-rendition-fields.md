# M4-T145 Map fields on the complete reopened review set

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T145-signing-rendition-fields |
| Base | milestone/M4 |
| Depends on | T16, T29, T71, T79, T84, T85, T130, T134, T144 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Allow T85 geometry to be reused after persistence only for the exact complete set of reopened backgrounds, with mode, order and review identity preserved.

## Scope

Internal helpers and tests under packages/signing/src/pdf/, the corresponding private lane wiring in packages/signing/src/sealed/review-rendition.ts and docs/signing-field-geometry.md. Preserve the existing T84 and T85 checks. The T134 integration may use existing private stencil construction in tests. No new package exports, persistence, network, new mark formats, recipient release, UI or role changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the original checked T16 review and independently supplied immutable T71 slot expectations from the same verified review. Match exact envelope, tenant, mode, revision, source, page count, document order, resource, upload and ciphertext version identities and complete frame digests. Enforce T29 uniqueness and cumulative byte, page and pixel budgets before and during the sequential opens. Use T144 checks for every slot. Require one of the two fixed authenticating lane implementations. Test rejection of a substitute opener even if constructed with the shared factory. Reject a copy, unbound callback result or item from another job. Retain only immutable snapshots and fail the entire operation on any mismatch or cancellation.
- [ ] Keep a separate registration from the T84 writer path. Bind T134's authenticated review scope to the verified T144 set, including the exact company, envelope and revision. Require T134 to reject a valid scope, assignment and draft for a different revision even when all field IDs match. Support T85 exact coordinate and clip computation on the authenticated set with no arithmetic drift. Preserve the original review binding, enforce freshness after asynchronous work and on every subsequent use, and reject changed plans, grants and measured facts. Do not allow a single T130 result, geometry-only correspondence or any caller-created set to grant mapping. Keep private worker documents and ungranted fields out of recipient responses. Document the trusted caller and remaining authority, audit and release checks.
- [ ] Test full standard, sealed and secure-send sets made from real T84 outputs including nonintegral sizes, multiple documents and restricted standard grants. Compare all mapped results with pre-persistence T85 and test the same T134 stencil bytes on both paths. Test swaps of equally sized backgrounds, missing, duplicate and extra slots, a changed plan during opening, cancellation after one success, exhausted aggregate limits and no observable partial result.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Reuse T85 only after the T144 set passes independent slot and budget checks.

- todo — Preserve the T134 review binding after reopening. Include the cross-revision regression on the T144 path.

- in_progress — Open the full authenticated set and preserve the exact review scope through T85 field mapping and T134 stencils.

- in_progress — PR #539. Check that a caller-built opener cannot register substitute authentication as a T144 lane. Keep Node dependencies out of the sealed browser.

- in_review — PR #539 at 42ec3b4. Hosted run 52348719042 passed. Independent review assigned. Check T144 fixed-lane authentication, complete ordered budgets, T85 and T134 bindings.

- changes_requested — Round 1 on PR #539. Close all mapping and stencil entry points, bind the full plan and grants to the pinned revision and drain pending slot work.

- changes_requested — Fix 1 assigned at 42ec3b4. Keep the shared implementation private. Compare the T16 review to the trusted T79 scope and assignment together. Test substitutions and early exits including pending rejection.

- in_review — PR #539 at 4520dbf. Hosted run 52357973694 passed. Independent review assigned. Check live registrations, T79 assignment comparison, browser module resolution and safe completion of pending slot jobs.

- changes_requested — Round 2 on PR #539. Match unordered T79 collections by full keyed contents, preserving ordered scopes.

- changes_requested — Fix 2 assigned at 4520dbf. Allow equivalent projections in the initial comparison. Retain the exact original plan snapshot for freshness and test reordering against authentic T79 evidence.

- in_review — PR #539 at 8d29518. Hosted run 52366515146 passed. Independent review assigned. Round 3 checks keyed collection equivalence, ordered slots and original T16 freshness.

- in_review — APPROVE. Hosted run 52366515146 passed. Round 3 approved. Checked complete reopened sets match T79 keyed contents and preserve ordered slots and the exact T16 review.

- done — PR #539 squash-merged at 12dcff1. Round 3 approved. Checked complete reopened sets match T79 keyed contents and preserve ordered slots and the exact T16 review.
