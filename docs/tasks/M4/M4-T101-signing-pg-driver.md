# M4-T101 Qualify the private PostgreSQL driver and its binary command encoding

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T101-signing-pg-driver |
| Base | milestone/M4 |
| Depends on | T87, T88 |
| Requirements | SIG-2, SIG-4, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Prove that the direct Node driver can send the exact private bytes and recognize a completed transaction before any signing operation is exposed.

## Scope

Only apps/worker/package.json, pnpm-lock.yaml, isolated driver tests under apps/worker/src/signing/, docs/signing-driver.md and proposed decision 0069. Follow T88 and T87. Use only development dependencies until service integration. No signing login, real credentials, live network or databases, roles, migrations or app entry points. T53’s temporary branch-only read-only public npm resolver pattern is allowed with no scripts, credential persistence or uploads. Remove that job before review.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Qualify the exact pure-JavaScript pg release selected in T88 with Node 24.23.0 and the workspace pnpm version. Verify current official release, types, integrity, engine, scripts, native optional path and transitive licences. Explain effective environment defaults including connection, TLS, credentials and diagnostics. No broadening licence rules, disabling age gates or changing unrelated versions. Identify any incompatible pin before adopting a replacement.
- [ ] Use the real Client against a bounded synthetic in-memory protocol fixture. Assert fixed extended query, binary bytea parameter, exact bytes including zero and non-UTF-8, and canonical text results. No SQL interpolation. Distinguish command completion from ReadyForQuery, explicit rollback tags, disconnects, notices and errors at commit. Demonstrate fixed test outcomes with no input, URL, error cause or raw packet output.
- [ ] Document the verified APIs, constraints on buffering and parser types, client errors and event handling. Identify the specific TLS, role, transaction, resource and diagnostic tests still required against isolated PostgreSQL and the deployment topology. Do not grant authority or assume a successful write from the test fixture.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify the service driver before adding a direct connection. Serialize dependency lockfile changes with T90 and T91.

- in_progress — Qualify the pinned pure JavaScript driver against an in-memory protocol fixture. Keep production access disabled and isolate lockfile changes.

- in_review — PR #488 at 97308a7. Hosted run 52165371334 passed. Independent review assigned. The private driver is a development dependency. The synthetic transcript tests cover binary binds and interrupted commits. Both CMS checks passed in run 52165371474.

- in_review — APPROVE. Hosted run 52165371334 passed. Round 1 approved. The pg 8.23.1 development fixture verifies binary binding and commit acknowledgments. T113 follows with the transaction runner.

- done — PR #488 squash-merged at 6c966a8. Round 1 approved. The pg 8.23.1 development fixture verifies binary binding and commit acknowledgments. T113 follows with the transaction runner.
