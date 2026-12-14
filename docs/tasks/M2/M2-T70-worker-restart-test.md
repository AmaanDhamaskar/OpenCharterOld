# M2-T70 Make extraction restart checks observe the bound listener

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T70-worker-restart-test |
| Base | milestone/M2 |
| Depends on | T26 |
| Requirements | REC-4, REC-5, ROLE-4, ADM-2 |
| Security-sensitive | yes |

## Goal

Remove the port allocation race in the real worker restart fixture and surface early exit without sensitive output.

## Scope

Only apps/worker/src/index.test.ts and test-only helpers if needed. Preserve all runtime paths, exact security assertions and the startup deadline.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Hosted run 49298739552 at index.test.ts line 222 observed zero calls. The restart fixture releases a health port before allocating its fake RPC listener, allowing that listener to take the same port. Reserve the fake upstream before selecting a distinct health port. Verify worker readiness before expecting a claim and surface early exit with fixed diagnostics. Keep the occupied-listener negative test, clean shutdown and restart coverage. Never print process output or credentials.
- [ ] Demonstrate the collision risk with controlled allocation or an equivalent deterministic assertion. Run the restart case repeatedly in addition to the full suite. Do not mask missed claims with retries, sleeps or longer arbitrary timeouts.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T26.

- in_progress — Executor assigned the worker restart fixture only. Ensure the fake RPC and worker loopback ports are distinct, preserve all denial checks and verify repeated restarts.

- in_review — PR #129 at 78212b9. Fresh independent review assigned.

- changes_requested — Round 1 verified ten consecutive restarts. Remove raw HTTP objects from assertion operands before merge. Fix 1 queued.

- changes_requested — Fix 1 assigned. Assert calls.length and compare redacted method, path and body projections. Keep raw response objects and headers out of failed test output.

- in_review — PR #129 at 5362c53. Fixed diagnostics and request assertions. Independent second review assigned.

- in_review — APPROVE. Hosted run 49308436142 passed. Independent review confirmed all ten repeated restart checks and safe failure output.

- done — PR #129 squash-merged. Worker fixture uses distinct ports and checks readiness before each claim. No runtime change.
