# M2-T91 Isolate the development trace fixture from concurrent cache changes

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T91-trace-fixture |
| Base | milestone/M2 |
| Depends on | none |
| Requirements | ROLE-3, ADM-2 |
| Security-sensitive | yes |

## Goal

Keep M1-T67's callback privacy test reliable during parallel runs of the full suite.

## Scope

Only scripts/dev-traces.test.ts, a directly related test helper if needed, and docs/CI.md. No runtime, logger, CI workflow or global test concurrency changes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Copy the required dependencies into the disposable workspace without traversing the live Vitest cache. Retain relative pnpm links and the offline dependency layout. Preserve failures for missing required inputs. Do not silence errors or retry the whole fixture.
- [ ] Prove deterministically that transient cache entries are excluded, required dependency links resolve, both supported launch paths still run, and all existing output, status, header, trace, shutdown and cleanup assertions remain active.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — PR #162 job 152241694039 failed during fixture setup when cp could no longer stat a transient .vitest-cache entry. Keep the callback privacy assertions intact.

- in_progress — Executor assigned to isolate the development trace fixture from concurrent Vitest cache updates. Preserve all callback checks.

- in_progress — PR #163 at 4ab2d02. Hosted verification running on the isolated cache fixture.

- in_review — PR #163 at 4ab2d02. Hosted run 49457453868 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49457453868 passed. The fixture excludes the live cache while preserving dependency links, missing-input failures and both callback privacy tests.

- done — PR #163 squash-merged at fb4e0e4. The fixture excludes the live cache while preserving dependency links, missing-input failures and both callback privacy tests.
