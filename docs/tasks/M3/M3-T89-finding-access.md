# M3-T89 Authorize workspace finding pages and exact dismissals

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T89-finding-access |
| Base | milestone/M3 |
| Depends on | T32 |
| Requirements | AG-3, AG-4, AG-9, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Allow only current authorized users to inspect and dismiss a particular version of a workspace finding.

## Scope

Migration 04810, rollback tests and docs/finding-access.md. Use T32 storage, current source access and existing session checks. No browser code, worker privilege changes or new detector.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Expose bounded, stably paginated results and exact-version dismissal through scoped operations only. Recheck current company, role, workspace and source eligibility. Prevent disclosure of withdrawn, stale, sealed or privileged sources through content, counts, links, errors or cursors. Preserve existing restrictions on reading document content.
- [ ] Require an exact current version and live authorization for dismissal. Audit changes, make retries safe and demonstrate that an unchanged rerun remains dismissed while a material change reopens it. Prove all role and operation denials, stale receipt rejection, loss of access, evidence withdrawal and cross-tenant isolation. A dismissal cannot change an obligation or approve an action.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Split human access from T32 service writes. Keep migrations ordered before T55.

- in_progress — Migration 04810. Verify T32 source_fact_version separately from material version. Keep current and eligible evidence scoped through listing and exact dismissal. Include guest, operator and tenant isolation, cursor and stale state tests.

- in_review — PR #314 at 8b4ce2d. Hosted run 51580728009 passed. Independent review assigned. Check exact current source eligibility, roles, retries and audit. T90 owns multi-transaction race coverage.

- changes_requested — Round 1 on PR #314. Clock corrections can conceal a new review. Another authorized actor must not appropriate the dismissal receipt.

- changes_requested — Fix 1 assigned at 8b4ce2d. Bind the full ordered manifest under T32 filing locks without changing material-version rules. Test nonmonotonic time and second-actor denial. Limit changes to 04810, tests and docs.

- in_review — PR #314 at 81fb70d. Hosted run 51584472793 passed. Independent review assigned. Round 2 checks exact manifest capture on the head and filing, independent of timestamp and material version, and second-actor denial.

- in_review — APPROVE. Hosted run 51584472793 passed. Round 2 approved. Migration 04810 gates pages and dismissal on current sources and the full verified manifest. Older term findings need a fresh filing. Extend the Vault check for M4 seals.

- done — PR #314 squash-merged at b2525a2. Round 2 approved. Migration 04810 gates pages and dismissal on current sources and the full verified manifest. Older term findings need a fresh filing. Extend the Vault check for M4 seals.
