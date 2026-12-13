# M1-T47 Disposable authenticated vault browser runner

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T47-vault-browser-runner |
| Base | milestone/M1 |
| Depends on | T09, T32 |
| Requirements | REC-3, REC-4, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T16, T17, T18 and T23 a reproducible way to exercise real worker authorization, encryption and inspection on the local test stack.

## Scope

Browser test runner scripts, Playwright configuration, test-only helpers and runner tests. Reuse the disposable Auth project. No product, workflow, migration or dependency changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide an explicit local integration option for authenticated browser tests that need T08 sandbox support. Start the real T09 worker against the exact disposable Supabase project on loopback. Give only the worker a fresh ephemeral master key and that project’s service credential via its environment. Ensure the web process receives the corresponding private worker origin without either secret. Keep all real deployment settings out of the fixtures and subprocesses.
- [ ] Check readiness, reject port collisions, fail safely on unavailable prerequisites, and clean up on failures or cancellation. Preserve the gateway, email confirmation, disabled logging and local-only protections. Never print or persist credentials, links or document content. Test isolation and failure handling.
- [ ] Demonstrate a real request reaching the worker with disposable Auth and record the sanitized outcome. Keep existing browser stages usable on hosts without a converter. Document the command and the extension point for per-company job processing in T12 and T17. T16 owns the complete interactive upload scenario.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T09, T32.

- in_progress — Executor assigned isolated worker-backed browser option with T09 and T55. Preserve default browser modes, disclose no credentials and keep real converter tests opt-in. Coordinate no changes to T56’s access spec.

- in_review — PR #71 at 6297846. Fresh independent review assigned.

- changes_requested — First fix assigned. Run authenticated tests only against a production build, including worker-backed checks. Keep all existing assertions and use a bounded build allowance suitable for a two-CPU host. Bound and cancel setup commands and bound teardown independently. No further dev-mode Auth fixtures.

- in_review — PR #71 at a910601. Round 2 assigned to check production-only Auth, trace protection and bounded setup and teardown, including provisioning interruption. T67 independently protects normal dev commands.

- changes_requested — Second fix assigned. Immediately restore strict process environment isolation for the direct health web launch, including a synthetic subprocess regression test. T61 owns deployment-file safeguards and full smoke lifecycle coverage.

- in_review — PR #71 at a5d0b8e. Round 3 assigned to independently verify the restored environment allowlist, protected Auth runner, worker integration and shutdown. T61 covers the remaining health safeguards before T65.

- in_review — APPROVE. Hosted run 49161899022 passed. The reviewer passed 1,200 unit and 50 browser checks. The production Auth probe verified real worker denials, an encrypted upload, matching download and one matching audit entry.

- done — PR #71 squash-merged. T61 owns remaining smoke isolation, T64 owns preflight diagnostics and T66 adds extraction. Use only production builds for Auth checks.
