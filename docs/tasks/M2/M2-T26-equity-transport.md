# M2-T26 Add authenticated private Equity request transport

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T26-equity-transport |
| Base | milestone/M2 |
| Depends on | T04, T06, T56 |
| Requirements | EQ-1, EQ-2, EQ-4, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Route bounded Equity commands between authenticated server and worker without a new public credential.

## Scope

Only apps/worker internal POST /equity transport and authorization, isolated transport tests and docs/equity-transport.md. T56 supplies the wire contracts and T57 the web client. No runtime posting handlers, ledger writes or UI. Reuse M1 transport safeguards.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] At the worker, independently verify the forwarded bearer and membership and match tenant, current user, operation and expected revision. Enforce current T04 permissions, private configured origins, authenticated encrypted cross-host transport, only literal loopback for local HTTP, no redirects, no cache, body and time limits, cancellation and strict envelopes. Keep unimplemented operations disabled. No query, data or secret diagnostics.
- [ ] Test direct route behavior, stale identity, ambiguous or malformed payload, denied scope, timeouts, oversized responses, redirects and safe receipt matching. Reuse existing authentication and avoid duplicate transports. Document supported setup and wire contract.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04, T06.

- todo — Worker receiver and authorization only. Use T56 contracts at POST /equity. T57 owns the caller. T28 enables the handlers.

- in_progress — Executor assigned the private worker receiver. Enforce T56 wire checks, independently verify the caller and current grant, and keep every operation disabled in production pending T28.

- in_review — PR #126 at 888036e. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49293621852 passed. 45 Equity transport tests, native Node 24 and Vault compatibility passed. Require T58 before enabling production handlers.

- done — PR #126 squash-merged. Receiver verified with all operations disabled pending T58 and T28.
