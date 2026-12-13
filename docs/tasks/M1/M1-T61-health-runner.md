# M1-T61 Release smoke-test listeners before authenticated browser runs

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T61-health-runner |
| Base | milestone/M1 |
| Depends on | T09, T55, T47 |
| Requirements | ADM-2, ROLE-3 |
| Security-sensitive | yes |

## Goal

Health tests passed on two local runs but left the Next dev listener active. The production Auth suite correctly rejected reuse of the occupied port. T09 also registers handlers when real settings are present. Keep smoke-test processes isolated from deployment settings before T12 can start background work.

## Scope

Only playwright.config.ts, the health smoke spec, new smoke-specific launcher or test helpers and their tests and documentation. No edits to T47, Auth configuration, workflows, product code or normal development commands.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Ensure the health stage starts its own web and worker on loopback only. Prevent both from using deployment settings or real credentials, including values from environment files. Do not run actual job processing. Preserve both health checks and the signed-out redirect test. Avoid reusing or killing unrelated listeners. Keep telemetry disabled and avoid credential or URL logging.
- [ ] Make cleanup reliable on normal exit and startup failure. Check that interruption cleans up only the owned processes. Test isolation and stale-listener denial. Verify two successive smoke runs exit cleanly with the ports available between them, then run the existing authenticated stage. Preserve the Auth logging and verification guards and document how to reproduce the checks.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Queue after the current work. Reserve the root health Playwright config for this task. T47 owns the separate Auth configuration and runner.

- todo — T47 changes the web launch command after reproducing an orphaned Turbo child. Build on that fix for process isolation, environment safeguards and lifecycle tests.

- in_progress — Executor assigned the remaining health-stage safeguards. Build on the T47 web allowlist and keep its regression test, updating it only to match the protected launch mechanism. Isolate deployment files and the worker and verify listener ownership before T65.

- in_review — PR #80 at fa75fb5. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49174503457 passed. The reviewer repeated all three smoke checks twice, rebound both ports and passed 23 Auth and 25 UI tests. Interruption preserved an unrelated listener.

- done — PR #80 squash-merged. Isolated smoke servers exclude deployment settings and release both ports after use, including interrupted runs.
