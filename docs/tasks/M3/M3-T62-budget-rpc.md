# M3-T62 Connect the worker budget guard to verified database receipts

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T62-budget-rpc |
| Base | milestone/M3 |
| Depends on | T10, T17, T18, T60 |
| Requirements | AG-7, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Use the verified interactive worker session and the exact T10 RPCs for every production T18 budget operation.

## Scope

apps/worker/src/agent/budget and narrowly scoped reuse of internal journal transport and session helpers, tests and docs/agent-metering.md. No provider adapter, registry, scheduled lease or migration.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Expose a private production factory binding the T18 guard to T10 with no untrusted transport or session overrides. Verify the actor, live bearer and exact request context. Send only the expected claims and accounting parameters to the fixed procedures. Require committed matching responses with exact integer decoding, no duplicate fields or partial pages, and final authority and deadline checks. Preserve conservative retry and settlement rules.
- [ ] Exercise the factory using a loopback HTTP database fixture and mocked provider. Check exact requests and responses, cancellation, malformed JSON, concurrent retries, stale sessions, grant denial, expiry before dispatch, timeouts and lost replies. Prove no provider I/O without the committed reservation and no bearer, credentials or prompt in accounting data or errors.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate the T18 reservation logic from its authenticated HTTP adapter so T60 can extend the shared journal transport safely.

- in_progress — Bind the approved T18 guard to T10 through fixed authenticated procedures and a live interactive session. Verify exact committed responses, lost replies and final authority before dispatch and release.

- in_review — PR #280 at fb48cf4. Hosted run 49706814312 passed. Independent review assigned. Verify real T10 receipt compatibility, live authority, definitive settlement and no provider I/O on ambiguous retries.

- in_review — APPROVE. Hosted run 49706814312 passed. Round 1 approved. Production adapter rechecks live actor and exact committed reservation before dispatch and settlement before output. Loopback tests covered lost or ambiguous replies.

- done — PR #280 squash-merged at 7f17099. Round 1 approved. Production adapter rechecks live actor and exact committed reservation before dispatch and settlement before output. Loopback tests covered lost or ambiguous replies.
