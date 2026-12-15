# M2-T112 Run the private Equity worker in disposable browser checks

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T112-equity-browser-worker |
| Base | milestone/M2 |
| Depends on | T26, T57, T68, T92 |
| Requirements | EQ-1, EQ-2, EQ-4, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Run T28 and subsequent Equity browser cases against the production web server, loopback worker and disposable Auth project during normal hosted verification. The existing opt-in vault conversion suite needs extra binaries.

## Scope

Disposable auth browser runner scripts and unit tests, Playwright auth configuration, browser test settings and a small worker transport smoke test, docs/equity-browser.md. No worker or web production edits, workflow or permission changes, new dependencies, migration changes or posting activation.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Start the actual loopback worker in the ordinary pnpm test:e2e:auth run with disposable verified project settings. Supply the public API configuration and a matching ephemeral service key to that worker alone. Configure the private web origin. Omit encryption, conversion and extraction in the ordinary path. Preserve the opt-in worker, sandbox and extraction modes, all isolation, environment, Docker, port, cancellation, cleanup and log safeguards. No credentials or private responses in artifacts, logs, URLs or test failures.
- [ ] Support a dedicated Equity spec pattern in Playwright. Verify the real private listener rejects unauthenticated requests and that the web and worker stay healthy in the production harness. Exercise environment isolation, defaults and unchanged opt-in behavior with tests. Document how T28 and subsequent tasks add cases to the default CI path without enabling any vault conversion. Verify the new smoke test runs on hosted CI.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — The current default hosted browser suite omits the worker. T28 needs the live service without the optional document sandbox.

- in_progress — Assigned default production browser coverage for the real Equity listener. Preserve vault opt-in, key isolation and all existing verification checks.

- in_review — PR #189 at f7093e8. Hosted run 49492591333 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49492591333 passed. Round 1 confirmed the live worker rejected unauthenticated and malformed requests and both health checks passed. 35 authenticated browser tests passed. Default tests require Linux Docker 28 or later. Optional vault binaries were outside this run.

- done — PR #189 squash-merged at 2e1c042. Round 1 confirmed the live worker rejected unauthenticated and malformed requests and both health checks passed. 35 authenticated browser tests passed. Default tests require Linux Docker 28 or later. Optional vault binaries were outside this run.
