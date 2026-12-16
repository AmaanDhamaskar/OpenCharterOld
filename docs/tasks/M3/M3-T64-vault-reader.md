# M3-T64 Read and rank audited agent vault evidence

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T64-vault-reader |
| Base | milestone/M3 |
| Depends on | T24, T63 |
| Requirements | AG-1, AG-2, AG-6, ROLE-4, ROLE-5, REC-4, REC-5 |
| Security-sensitive | yes |

## Goal

Supply T24 with authenticated page reviews and a ranked, audited search window for a single authorized workspace.

## Scope

apps/worker/src/agent/readers/vault, narrowly scoped reuse of existing private vault readers and docs/agent-vault-reader.md. No change to company-wide search behavior or public routes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T63 selection before opening each exact page or text derivative and recheck access on return. Verify successful audit and exact binding before decryption. Exclude privileged and sealed material. Reuse existing ranking and human decision contracts. Limit search to the T24 window, preserve partial coverage and exact citation positions, and fail closed on inconsistent reads.
- [ ] Run the real T24 skill with synthetic worker fixtures. Verify the returned citations and decisions, audit denial before decryption, missing pages, stale versions, revocation, mixed scopes, untrusted text, cancellation and bounds. No model access, session persistence or content logs.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep the audited content path separate from workspace selection and general reader integration.

- in_progress — Bind T63 to audited review and ranking for T24. Use synthetic worker fixtures with the real skill for this task. T43 will cover the full browser and gateway path. Keep all changes internal to the worker.

- in_review — PR #282 at b277af0. Hosted run 49708561987 passed. Independent review assigned. Verify audit before decryption, T24 proof and limits, authorization after every read, and preservation of existing vault behavior.

- changes_requested — Round 1 on PR #282. A successful gateway reply alone cannot prove the document audit committed.

- changes_requested — Fix 1 assigned at b277af0. Require verified commit-only gateway configuration before enabling the reader and reject rollback or conflicting preferences before key unwrap. Test all audit paths and nonempty filtered evidence. Include narrow private transport changes and deployment documentation.

- in_review — PR #282 at e618b1e. Hosted run 49711795323 passed. Independent review assigned. Round 2 checks verified gateway configuration, transaction replies and evidence filtering on all audited paths.

- in_review — APPROVE. Hosted run 49711795323 passed. Round 2 approved. All four audited paths require a verified commit-only gateway. T69 checks audit persistence and T43 the browser path.

- done — PR #282 squash-merged at 47ca970. Round 2 approved. All four audited paths require a verified commit-only gateway. T69 checks audit persistence and T43 the browser path.
