# M4-T277 Keep the full workspace import check reliable as signing grows

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T277-signing-import-scan-budget |
| Base | milestone/M4 |
| Depends on | T31, T226 |
| Requirements | AG-7, SIG-10 |
| Security-sensitive | yes |

## Goal

Preserve the repository-wide provider and credential boundary test under hosted runner load. Its five-second default expired on two unrelated PRs, #663 and #665. The same commits passed on retry.

## Scope

Only scripts/agent-import-boundary.test.ts and a brief note under the existing hosted checks section of docs/signing.md. Keep this a small test infrastructure change. No dependencies, workflow, runtime behavior or other timeout changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Confirm which scan exceeded the Vitest default in job 164603538318 and run 53154816831. Set a bounded per-test budget for the full workspace scan alone. Keep all manifest, credential, signing and provider checks, fixtures, assertions, paths, exclusions and per-file behavior intact. No shortcuts, retries or broader defaults.
- [ ] Run the existing full scan and negative boundary tests in hosted CI. Document the previous failure, how to run the check and the chosen finite budget.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Two five-second workspace scan timeouts on otherwise passing task heads. Keep all coverage.

- in_progress — Give only the repository-wide import scan a bounded budget and verify all existing boundary tests.

- in_review — PR #666 at d33a101. Hosted run 53159339156 passed. Independent review assigned. Check the scan alone gets 15 seconds and all 64 boundary tests are preserved.

- in_review — APPROVE. Round 1 on PR #666. Round 1 approved. Only the workspace scan now has 15 seconds. All 64 import checks passed.

- done — PR #666 squash-merged at f80a09f. Round 1 approved. Only the workspace scan now has 15 seconds. All 64 import checks passed.
