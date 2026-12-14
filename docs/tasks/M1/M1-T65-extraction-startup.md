# M1-T65 Start extraction for one configured company after worker readiness

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T65-extraction-startup |
| Base | milestone/M1 |
| Depends on | T12, T61 |
| Requirements | REC-4, REC-5, ROLE-4, ADM-2 |
| Security-sensitive | yes |

## Goal

Start T12 jobs only under explicit company configuration after the worker listener binds. Health smoke tests must not run jobs with deployment credentials.

## Scope

Worker configuration, startup, worker process tests, related docs and necessary configuration examples or allowlists. No handler, browser runner, conversion, crypto, database or public API changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Default to no background processing. Validate the explicit trusted company UUID and required worker settings before enabling jobs. Keep service and encryption keys worker-only. Fail closed for invalid settings with safe diagnostics and do not poll on a listener error. Do not add network services or accept requests to choose the company.
- [ ] Start the T12 loop once with the configured company. Use the T49 bounds and cancellation, stop on shutdown and drain or cancel active work without leaving children or starting another claim. Verify disabled mode, invalid settings, failed startup, correct scoped dispatch, termination during work and restart with local synthetic tests. Document T66 configuration and operator startup. Preserve existing health and upload flows.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T12, T61.

- in_progress — Executor assigned the opt-in T12 worker startup for one trusted company. Require successful binding first, preserve default disabled mode and test cancellation with no external services.

- in_review — PR #85 at cbbc1c5. Fresh independent review assigned.

- in_review — PR #85 at 3a7be1c. Resolved a documentation conflict with T70 in docs/worker-vault.md, preserving the search paragraph and extraction section. The eleven-file task delta is unchanged. Review continues on the integrated head.

- in_review — APPROVE. Hosted run 49191528078 passed. The reviewer verified the integrated branch, 2,131 unit and 1,092 opt-in worker tests, three health tests and live converter cancellation and restart.

- done — PR #85 squash-merged. Scoped extraction starts only after binding. The worker checks the optional LibreOffice path on conversion. T66 awaits T64.
