# M4-T06 Define a verifiable signing event chain

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T06-event-chain |
| Base | milestone/M4 |
| Depends on | T01 |
| Requirements | SIG-7, SIG-9, REC-6, ROLE-5 |
| Security-sensitive | yes |

## Goal

Supply a deterministic event format and a verifier used by storage and certificate export.

## Scope

Internal packages/signing/src/signing-events.ts plus directly related modules, tests and ADR 0030 under docs/decisions. Define one canonical encoding portable to PostgreSQL. No package exports, new dependencies, persistence, identity resolution or issuance in this task.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Strict versioned bounded records bind tenant, envelope, sequence, UTC instant, event type, actor or recipient reference, source commitment and previous event digest. Cover sends, views, consent, signatures, delivery, terminal states and revocations. Keep private detail encrypted and excluded from logs. Ensure the database can reproduce canonical bytes exactly, independent of locale and JSON object insertion order.
- [ ] Use platform SHA-256 on canonical JSON of the whole preceding event with a defined genesis. Verify sequence, tenant, envelope and externally expected head and count. Explain why checking an unanchored chain cannot detect truncation or replacement of the whole chain.
- [ ] Supply portable synthetic vectors and tests for reordered keys, malformed times and encodings, changed records, deletion including tail, duplicate or reordered events, missing or wrong head and cross-tenant splice. No claim of signature authority from hash verification alone.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Design portable verification before persistence.

- in_progress — Define canonical event bytes with tenant, immutable revision, actor and evidence binding. Check the external head and count. Include portable SQL fixtures in ADR 0030.

- in_review — PR #407 at 726677a. Hosted run 51965788191 passed. Independent review assigned. Check portable chain bytes, trusted head and count, tampering and cross-company denials.

- in_review — APPROVE. Hosted run 51965788191 passed. Round 1 approved. Independent expected head and count required. T10 will run the matching PostgreSQL vectors.

- done — PR #407 squash-merged at ee13ea1. Round 1 approved. Independent expected head and count required. T10 will run the matching PostgreSQL vectors.
