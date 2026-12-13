# M1-T67 Keep authorization callback queries out of development traces

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T67-dev-traces |
| Base | milestone/M1 |
| Depends on | none |
| Requirements | ROLE-3, ADM-2 |
| Security-sensitive | yes |

## Goal

T47 round 1 reproduced complete callback queries in the Next.js 16.4.6 development trace with a noncredential marker. The callback may carry an authorization code. Protect normal local development and document the supported commands. T47 separately moves authenticated browser tests to production builds.

## Scope

apps/web package development command or development-specific configuration, focused regression tests and related documentation. Do not edit app sign-in behavior, dependencies, lockfiles, Playwright configs, browser test runners or the production authentication flow. Do not modify installed packages.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Ensure the documented root and web package development commands do not persist callback query values to traces or logs, including on shutdown. Preserve loopback, telemetry and console protections. Prevent recording before it happens. No cleanup-after-recording workaround. Check the exact pinned framework behavior and explain how future upgrades are verified.
- [ ] Use only a synthetic noncredential marker in a clean local project without any real Auth settings. Reproduce and verify absent markers in output and trace files after normal requests and shutdown. Include a repeatable regression test and a check that the callback was reached. Never send working credentials to an unprotected development listener.
- [ ] Update local sign-in instructions and decision 0006 with the protections, limitations of raw framework commands and recommended handling of earlier local traces. No weakening of verification checks. Production Auth tests only for any actual disposable sign-in flow.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment. T47 exposed that ignoring framework console requests does not protect the development trace.

- in_progress — Executor assigned development trace isolation and a synthetic marker regression. The pinned Next.js trace implementation reads NEXT_TRACE_SPAN_THRESHOLD_MS. Verify all recording paths empirically. No working credentials or live Auth flows on a dev server.

- in_review — PR #73 at 5f35890. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49147685979 passed. Both documented dev commands kept noncredential markers out of traces and logs before and after shutdown. The prior configuration recorded the marker. The independent suite passed 1,836 unit tests.

- done — PR #73 squash-merged. Use the two supported launch commands. Raw framework development commands can retain callback query values. Treat older traces as sensitive.
