# M0-T11 Environment-only test database connection

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T11-test-connection |
| Base | milestone/M0 |
| Depends on | T03's test runner contract for integrated verification |
| Requirements | ADM-2, ROLE-3 |
| Security-sensitive | yes |

## Goal

The test database client must use the explicitly configured password and TLS settings. The T03 review reproduced an empty password falling back to a local credentials file. The deployment CLI and this Python test client use different code paths.

## Scope and permitted files

Own scripts/db/test_connection.py and focused tests under scripts/db/. Take the existing client on task/M0-T03-tenancy as the starting point. T03 retains the deployment runner, migrations and RLS tests. No unrelated web, worker or schema changes.

## Acceptance criteria

- Refuse missing and empty passwords before running psql. Prevent ambient password-file or service configuration from determining credentials or target. Do not put credentials in argv, diagnostics, logs or files.
- Preserve required TLS and verification modes. Reject duplicate, unsupported or ambiguous credential and transport settings. Support percent-encoded credentials and database names.
- Prove the failure modes with synthetic regression tests. Verify the normal rollback-isolated test runner with the T03 overlay on a disposable local target. Never connect to a remote project for this check.
- Run frozen install, lint, typecheck, unit tests and database tests with the integrated runner. Keep existing interfaces for callers.

## Log

- in_progress — Assigned as the independent test-client scope after T03's two deployment fix rounds. Resolve the shared file in favor of the reviewed T11 client when integrating T03.

- in_review — PR #11 at 752f00f. Fresh security reviewer assigned after 42 focused tests and disposable local TLS verification.

- in_review — APPROVE. Independent TLS and SCRAM checks passed for all three allowed modes. The invalid hostname was rejected and both local test targets preserved their state.

- done — PR #11 squash-merged. Preserve this client and its 42 regressions when reconciling PR #5.
