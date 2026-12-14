# M1-T66 Exercise company-scoped extraction on the disposable browser stack

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T66-extraction-browser |
| Base | milestone/M1 |
| Depends on | T47, T59, T64, T65 |
| Requirements | REC-4, REC-5, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Extend the T47 worker test option with a fictional company fixture for T17, T18 and T23. Verify a real job lifecycle without a live model.

## Scope

Auth browser scripts, test-only helpers, opt-in worker browser tests and relevant documentation. No product handlers, SQL migrations, external services, CI, or shared UI changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Establish one dedicated fictional company with verified synthetic test accounts in T47’s disposable project. Enable T65 for that company alone under explicit test configuration. Keep secrets isolated in memory and out of logs, files, browsers and other subprocesses. Do not weaken the logging guards, port ownership, cleanup or failure checks. Keep ordinary tests usable without conversion tools.
- [ ] Use the T59 agreement in a real worker upload and check the job publishes expected counts for the exact version with one completion event and an audited read. Prove a privileged document gets no job or derivative. Expose only safe test helpers to T17, T18 and T23. Test startup failure and cancellation and document the opt-in run. T17 owns the interactive review and source verification.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T47, T59, T64, T65.

- in_progress — Executor assigned opt-in extraction fixtures on the disposable production Auth stack. Use T65’s trusted company only for the dedicated worker and T64 for preflight. Keep normal Auth and worker uploads usable without conversion dependencies. Coordinate helpers for T17, T18 and T23.

- in_review — PR #89 at 3626037. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49203303826 passed. Independent checks passed with 62 browser tests, including real worker extraction, exact-version audit and privilege exclusion.

- done — PR #89 squash-merged. Use OPENCHARTER_AUTH_BROWSER_EXTRACTION=1 with the production Auth runner for T17, T18 and T23.
