# M4-T12 Define the provider boundary for signing and secure send

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T12-provider-interface |
| Base | milestone/M4 |
| Depends on | T01, T02 |
| Requirements | SIG-1, SIG-8, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Specify a small typed provider interface and a test-only fake that cannot confuse a pending delivery with a completed signature.

## Scope

Internal packages/signing/src/provider.ts and focused tests, docs/signing-provider.md. No new package exports, credentials, network, registrations, provider SDKs, persistence or production adapters. Leave the built-in implementation and dispatch selection to later tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use typed inputs, closed Zod results and opaque references to tenant-bound persisted operations. Model a reviewed send or share, status lookup, revocation, finalization and receipt recovery with explicit retry semantics. Distinguish attempted, accepted, unknown and committed outcomes. No raw key, passphrase, recipient credentials, arbitrary outbound target or document bytes in the common contract.
- [ ] Require implementers to resolve approval and authority from the trusted store inside each effect and enforce the same restrictions for retries. Caller flags, model output and provider assertions cannot authorize a send, signature, closure or ledger operation. Preserve signed-grant proposal and consent completion as separate local operations.
- [ ] Use a fake in tests to cover serial, parallel, secure-send, unknown delivery, revoked, replayed and mismatched operation receipts. Demonstrate denial of an external provider in the absence of an approved implementation. List which guarantees require database-backed integration.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Define the provider boundary without enabling external services.

- in_progress — Specify the internal provider operations and fake-backed retry and recovery tests. Keep all authority and final decisions local.

- in_review — PR #468 at c3490b5. Hosted run 52096449074 passed. Independent review assigned. Check opaque scope, result validation, retries, ambiguous handoff, live authority and separation from linked decisions.

- changes_requested — Round 1 on PR #468. Receipt recovery accepts pending results and the fake lacks an independent revocation decision.

- changes_requested — Fix 1 assigned at c3490b5. Fix 1 assigned at c3490b5. Validate results per method and test a separate recorded revocation decision on initial use and replay.

- in_review — PR #468 at c86cf5d. Hosted run 52100548120 passed. Independent review assigned. Round 2 checks method-specific results and separate revocation authority.

- in_review — APPROVE. Hosted run 52100548120 passed. Round 2 approved. Opaque provider contract with method-specific results and independent revocation approval in the fake.

- done — PR #468 squash-merged at ce1cfe5. Round 2 approved. Opaque provider contract with method-specific results and independent revocation approval in the fake.
