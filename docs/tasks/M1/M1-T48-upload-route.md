# M1-T48 Same-origin web upload for documents and versions

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T48-upload-route |
| Base | milestone/M1 |
| Depends on | T09, T28, T41, T45 |
| Requirements | REC-3, REC-4, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Provide the T16 browser with a bounded upload endpoint for T09. Follow [decision 0009](../../decisions/0009-vault-transport.md).

## Scope

New apps/web/app/api/vault/upload route and internal upload helpers, tests and contract documentation. No global body limit changes, shared exports, worker, database or workspace UI changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Require same-origin authenticated POST and the configured public origin. Validate the full input for either creating a scoped document or appending to the displayed head with the exact parent. Prevent unauthorized scope, privilege or company changes. Never trust actor, media type or filename. Use the worker to inspect and persist the actual bytes.
- [ ] Bound both the declared and streamed body, reject compression and overlong metadata and enforce the 8 MiB file cap before worker dispatch. Handle timeouts, cancellation, retries and stale conflicts. Preserve the T09 idempotency contract. Verify the returned receipt against the request and tenant, return only safe uncached results, and keep secrets and file content out of diagnostics and URLs.
- [ ] Exercise successful creates and versions, malformed and oversized fixed and streaming bodies, cross-origin requests, missing permission, stale versions, wrong receipts and upstream errors. Document exact browser usage for T16.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Internal transport integration

The T28 and T41 helpers may receive optional cancellation and expected-identity preconditions for this route. Keep the current session checks and server deadlines, require the verified actor and company to match the upload target and reject changes before dispatch. A submitted ID is only a precondition. Never substitute browser values for the verified worker identity. Keep existing callers compatible, add no public package exports and cover cancellation and identity changes with regression tests. T58 uses existing read interfaces without modifying these helpers.

## Log

- todo — Wait for T09, T28, T41, T45.

- in_progress — Executor assigned same-origin uploads via T09. Preserve exact IDs and authenticated actor across ambiguous retries, cap both file and wire sizes, and verify receipts.

- in_progress — Extended internal T28 and T41 scope for optional cancellation and identity checks. Preserve existing session checks and deadlines, including when a request retries an older predecessor.

- in_review — PR #68 at 5e20066. Fresh independent review assigned.

- changes_requested — Queue a first fix for oversized worker success responses and prompt cancellation during session checks. Keep genuine request rejections distinct from unverified upload outcomes.

- changes_requested — First fix assigned to cover both worker response limits and an aborted caller during stalled authorization on each transport.

- in_review — PR #68 at 0f9750a. Round 2 assigned to verify safe ambiguous upload handling and termination during stalled authentication.

- in_review — Hosted run 49136245614 stopped on the synthetic verification logging probe before Auth fixtures. Database, unit and health checks passed. Retrying the same revision with the guard intact. Round 2 review continues.

- in_review — Both initial attempts of run 49136245614 stopped before Auth fixtures at the gateway preflight. T64 will distinguish startup failures and probe logging safely. Keep the review running and require green checks before integration.

- in_review — Hosted run 49136245614 passed on attempt 3 with no code changes. The preflight scripts and Supabase configuration matched the passing T58 revision. T64 remains queued for clearer diagnostics. Await independent approval.

- in_review — APPROVE. Hosted run 49136245614 passed. Round 2 passed 1,276 unit tests, including cancellation and ambiguous responses. CI passed on attempt 3 after two synthetic gateway preflight failures. T64 tracks the preflight.

- done — PR #68 squash-merged. T16 must keep the original IDs and submission on an ambiguous outcome. Cancellation before authorization prevents dispatch.
