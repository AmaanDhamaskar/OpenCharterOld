# M4-T13 Create scoped guest invitation, challenge and session credentials

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T13-guest-credentials |
| Base | milestone/M4 |
| Depends on | T01 |
| Requirements | SIG-2, SIG-3, SIG-9, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Provide worker-only primitives for a purpose-bound guest invitation, an independent email code and a fresh authenticated session.

## Scope

Internal packages/signing/src/guest-credentials.ts, related helper files, tests and docs/decisions/0034-guest-credentials.md. Use platform cryptography and existing key module conventions. No exports, database, dispatch, HTTP, mail or browser changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use independent high-entropy random invitation and session credentials of at least 128 bits. Use a signed invitation bound to the configured company, immutable envelope revision, recipient assignment, purpose and expiry. Keep private identity and content out of the invitation. Specify how the server verifies scope before any database lookup. Keep raw credentials out of stored projections.
- [ ] Generate an independent one-time email code with uniform platform randomness. Use keyed, domain-separated verifiers with a dedicated secret outside a database dump. Bind challenge and credential checks to their context and lifetime. Use constant-time comparisons for fixed-size authenticators. Reject malformed, ambiguous or oversized data. Document independent database consumption, rate limits, session rotation and revocation requirements.
- [ ] Test expiry boundaries, cross-tenant, cross-recipient, resource, revision, purpose, challenge and credential-type substitutions, changed inputs, wrong keys and safe errors. No secret, token, identity, digest or code in error output. Keep ephemeral examples synthetic. Record algorithm, versioning, key lifecycle and operational constraints in the ADR.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prepare the invitation, independent code and session primitives.

- in_progress — Implement guest credentials. Follow ADR 0033. Bind final candidate access to the attempt, distinct from initial signing or view-only access. Record the contract in ADR 0034.

- in_review — PR #417 at 37b4fb5. Hosted run 51992194476 passed. Independent review assigned. Check the full invitation scope, final attempt binding, independently generated codes, expiry, session and safe failure behavior.

- in_review — APPROVE. Hosted run 51992194476 passed. Round 1 approved. Bind guest secrets to their exact purpose and attempt. Implement consumption, rate limits, revocation and audited releases in the service.

- done — PR #417 squash-merged at 347765e. Round 1 approved. Bind guest secrets to their exact purpose and attempt. Implement consumption, rate limits, revocation and audited releases in the service.
