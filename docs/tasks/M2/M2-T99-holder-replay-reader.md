# M2-T99 Read a bound holder snapshot inside the worker

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T99-holder-replay-reader |
| Base | milestone/M2 |
| Depends on | T66, T81, T83, T88, T96 |
| Requirements | EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give the T38 projection a complete in-memory ledger and an exact authorized holder inside the trusted worker. Verify the original session, binding and head at delivery.

## Scope

Internal apps/worker/src/holder-replay modules, tests and docs/holder-replay-reader.md. Use the current authentication and origin safeguards and the T96 SQL contract. No public transport, startup, arithmetic, document access, edits to shared contracts, new dependencies or SQL.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Authenticate the original caller and exact company and grant with T88 rules and resolve only the caller's own T81 mapping, including admin self and holders without Equity scope. Keep the verified caller and service credentials strictly separate. Restrict service calls to the specified T96 operations with one company. Verify exact identities and microseconds, order, count, head, complete pagination and authorized stakeholder row. Preserve payloads and require official validation before projection. No new authority from user-controlled claims.
- [ ] Provide a narrow internal callback or equivalent for T38. Before releasing a projection verify the same bearer again and require T96 confirmation for the same binding and revision. Keep the ledger private. Enforce validated configured origins, bounded uncached responses, deadline, cancellation and strict safe errors without redirects, credentials or data in logs.
- [ ] Test realistic T81 and T96 scalar envelopes, multiple pages, legacy and denied sessions, stale authority, mismatched rows and claims, truncation, failed confirmation, role and tenant isolation. Verify no private dispatch under failed identity, no credential confusion and no result after cancellation or change.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate the T96 worker calls and authority checks from T38 projection and T39 presentation.

- in_progress — Assigned T96 bounded worker reads and final authorization. Preserve the exact actor, holder mapping, grant and ledger head.

- in_review — PR #173 at 9e86ad9. Hosted run 49472978628 passed. Fresh independent review assigned.

- changes_requested — Round 1 found proxy-sensitive service requests. Keep both privileged calls on a direct connection and test the process proxy configuration.

- changes_requested — Fix 1 assigned at 9e86ad9. Reuse direct worker transport safeguards for T96 and exercise the effective route with synthetic data.

- in_review — PR #173 at a3f1d49. Hosted run 49475577353 passed. Round 2 assigned to verify direct Supabase calls for Auth, mapping, replay and confirmation with process proxying enabled.

- changes_requested — Round 2 verified proxy isolation. The proxy test imports an API added in Node 24.14 and must still allow the suite to load on earlier supported releases.

- changes_requested — Fix 2 assigned at a3f1d49. Feature-detect the test API, retain the proxy check on CI and leave runtime code unchanged.

- in_review — PR #173 at 8825380. Hosted run 49477734401 passed. Round 3 assigned. Verify runtime detection and continued proxy coverage on CI Node 24.23.0.

- in_review — APPROVE. Hosted run 49477734401 passed. Verified direct connections, caller and service credential separation, complete replay and fresh authorization before delivery. Node 24.23 tested, earlier 24 releases checked by inspection.

- done — PR #173 squash-merged at a549afc. Verified direct connections, caller and service credential separation, complete replay and fresh authorization before delivery. Node 24.23 tested, earlier 24 releases checked by inspection.
