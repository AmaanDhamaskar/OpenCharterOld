# M1-T68 Reject unexpected redirects from configured Supabase endpoints

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T68-session-redirects |
| Base | milestone/M1 |
| Depends on | T28, T67 |
| Requirements | ROLE-3, ADM-2 |
| Security-sensitive | yes |

## Goal

T63 review found the Supabase SDK follows redirects by default. Both the shared server client and request proxy can make server-side calls using that default. Keep Auth and data API requests on the configured service.

## Scope

Only the shared apps/web/lib/auth client and request transport helpers, apps/web/proxy.ts, related tests and docs. Preserve public APIs and do not modify T63’s vault helpers, routes, production auth redirect targets, SDK dependencies or test runners.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Deny redirects for server-side Supabase calls in createSessionClient with and without deadlines, and in the proxy’s server client. Preserve valid Auth and PostgREST flows, existing cache, token freshness, cancellation, cookie and CSP protections. Distinguish SDK fetches from intentional browser navigation in the verification flow. No follow-up request to an unexpected destination. No diagnostics containing secrets.
- [ ] Exercise the configured transports with synthetic success and redirect fixtures. Verify denial without forwarding headers or bodies, same-host and different-origin redirects, deadlines and no regression in normal Auth or data operations. Run the authenticated browser suite on a disposable project in production mode. Document the supported origin behavior and any hosting implications.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment. T63 handles its own preflight call independently.

- in_progress — Executor assigned redirect rejection on both shared server Supabase clients. Verify ordinary production sign-in on the isolated Auth runner. Preserve intended browser navigation and keep SDK requests on the configured service.

- in_review — PR #78 at c04513a. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49160236792 passed. The reviewer passed 1,959 unit and 50 browser tests, including the production sign-in flow and synthetic redirect rejection.

- done — PR #78 squash-merged. Configure the canonical Supabase origin to serve Auth and PostgREST directly. Server requests reject same-origin and cross-origin redirects.
