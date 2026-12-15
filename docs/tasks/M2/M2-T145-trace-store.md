# M2-T145 Verify the development trace fixture reuses frozen dependencies

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T145-trace-store |
| Base | milestone/M2 |
| Depends on | T91 |
| Requirements | ROLE-3, ADM-2 |
| Security-sensitive | yes |

## Goal

Make both callback privacy tests run using the local frozen dependency layout reliably, including in a clean hosted checkout where the pnpm store is configured outside its default location.

## Scope

Only scripts/dev-traces.test.ts and directly related tests or documentation. No application, workflow, lockfile or package manager version changes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Prevent pnpm from trying to recreate the disposable modules directory or download dependencies at dev startup. Preserve the fixture’s minimal child environment and isolated workspace, required dependency checks and T91 cache exclusion. Never pass unrelated environment variables or credentials to the child.
- [ ] Exercise the supported root and web launches. Verify that an unexpected store path cannot silently cause a new install. Keep the real health and callback requests, output and trace privacy assertions, headers, server shutdown and cleanup. Do not resolve this by increasing timeouts, skipping checks or retrying tests.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — PR #234 job 152755058327 failed before starting root dev. The copied workspace reported an unexpected pnpm store location. T91 fixed a separate race in the dependency copy.

- in_progress — Assigned the isolated pnpm store mismatch in the callback privacy test on the hosted runner. Preserve full trace and header checks.

- in_review — PR #239 at 7ad51be. Hosted run 49605552512 passed. Independent review assigned after both development launches preserved the copied modules and left the alternate store unused.

- in_review — APPROVE. Hosted run 49605552512 passed. Round 1 approved. Both development launches reused the frozen dependencies with a different pnpm store path and verified that synthetic callback values stayed out of logs and traces.

- done — PR #239 squash-merged at 6e2aead. Round 1 approved. Both development launches reused the frozen dependencies with a different pnpm store path and verified that synthetic callback values stayed out of logs and traces.
