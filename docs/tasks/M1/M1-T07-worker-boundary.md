# M1-T07 Authenticated web-to-worker vault transport

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T07-worker-boundary |
| Base | milestone/M1 |
| Depends on | none |
| Requirements | REC-3, ADM-2, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give vault operations a typed, bounded server-only transport with authenticated identity and company. Keep the existing health contract.

## Scope

apps/worker transport, bootstrap, worker dependencies, Turbo environment allowlists, .env.example and deployment docs. Coordinate dependency lock changes. Leave actual storage and parsing to other tasks.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Verify the caller using Supabase Auth and check the trusted matching membership for the requested company before invoking an injected handler. Reject anonymous and mismatched users, redirects, oversized or malformed inputs and unsupported methods. The worker alone holds long-lived master and service credentials. Enforce loopback default and private, explicitly configured secure transport. No secrets in client bundles, errors or logs.
- [ ] Support bounded binary and structured responses. Follow [decision 0009](../../decisions/0009-vault-transport.md). T28 handles session and token forwarding on web. Document request, response, error, startup and worker environment contracts. Preserve health and startup when optional vault configuration is absent. Test with mocks and local HTTP fixtures.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Use the existing worker Zod pin 4.6.7 identical to the T04 candidate. The transport has no dependency on the proposal grammar. Avoid editing proposal modules. The client is split into T28. Keep worker-only credentials out of web environment passthrough.

- in_progress — Executor assigned the private worker endpoint and its configuration. Decision 0009 governs both ends. Use the same Zod pin as T04.

- in_review — PR #32 at 79a68c2. Fresh reviewer assigned to check the private endpoint and server-only environment settings against decision 0009.

- changes_requested — Round 1. The worker deadline must include unfinished socket writes. Queue the first fix for the next executor slot.

- changes_requested — First fix executor assigned for response completion and cancellation at the worker deadline.

- in_review — PR #32 at a0cbb4a. Fresh reviewer assigned to verify response completion and cancellation.

- in_review — APPROVE. Hosted run 49052486805 passed. The independent reviewer passed all 398 unit tests, including response write deadlines and the optional configuration smoke check.

- done — PR #32 squash-merged. The worker verifies the user and company before dispatch. The response deadline now extends through pending writes.
