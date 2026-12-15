# M2-T28 Connect the worker to restricted Equity storage operations

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T28-equity-storage-adapter |
| Base | milestone/M2 |
| Depends on | T27, T68, T83, T84, T88, T92, T112, T115, T116, T114 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-11, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Implement the private database adapter and register only configured, authorized handlers.

## Scope

Worker Equity service adapter, protected startup, package wiring, tests and docs/equity-service.md. No new SQL, grant expansion or web credentials.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Verify strict inputs and receipts for every read, proposal and approved posting. Use the correct scoped user and privileged credentials with tenant filters, current auth, no redirects, cancellation, strict size and time limits, safe PostgREST errors and no fallback writes. Keep operation allowlists and worker defaults fail closed.
- [ ] Exercise real isolated local Supabase and worker checks as well as mocks. Verify grant loss, metadata drift, wrong company, malformed and missing acknowledgements, content rejection, concurrent replay and service-disabled paths. Show no exposure to the browser or unauthorized direct posting.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T27.

- todo — Connect only the verified T68 adapter and T27 handlers. Own isolated end-to-end storage verification.

- todo — Require T83 and T84 before enabling production handlers. Confirm anonymous Auth callers receive no ledger access and cannot initiate a posting even with an otherwise eligible grant.

- todo — Require T88 strict RPC session checks before activation. Verify rejection of anonymous sessions at every boundary.

- todo — Require T92 before activation. Verify real proposal and approved posting persistence on a separate request and document the supported commit-mode configuration.

- todo — Use T112 to exercise the real worker and disposable Supabase in the standard authenticated browser suite, including independent durable proposal and posting checks.

- todo — Require active Auth account checks in T115 before enabling Equity operations.

- todo — Require T116 before activation to ensure decisions and posting recheck active accounts after waiting for the company lock.

- todo — Register posting after T114 so the startup changes preserve holder and document routing. Require T116 and T27 before enabling the service.

- in_progress — Assigned service registration with T68 and T27. Exercise actual T112 worker and disposable Supabase after T116. Preserve T114 holder support.

- in_review — PR #205 at e357bcb. Hosted run 49512921854 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49512921854 passed. Verified durable native and imported proposals and a single audited posting per approval across concurrent production worker calls. Require explicit worker activation after commit mode verification.

- done — PR #205 squash-merged at cabd0d0. Verified durable native and imported proposals and a single audited posting per approval across concurrent production worker calls. Require explicit worker activation after commit mode verification.
