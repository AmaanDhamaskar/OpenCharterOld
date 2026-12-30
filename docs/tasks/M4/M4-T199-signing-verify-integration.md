# M4-T199 Exercise a guest verification from command through confirmed reply

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T199-signing-verify-integration |
| Base | milestone/M4 |
| Depends on | T166, T177, T189, T190, T192, T194, T198 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Prove the real synthetic worker and PostgreSQL exchange, including the session cookie and both verified commands, before enabling any runtime access.

## Scope

Isolated test adapters and fixtures in scripts/db/, supabase/tests/isolated/ and packages/signing/src/guest-verification/ plus docs/signing-verify-worker.md. Follow T177. No migration, live credentials, production adapter, HTTP listener, security exemptions, grants or deployment.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T166 and T190 with T194 and the actual SQL admission, prepare and finish. Start with the T177 issuance path. Keep transaction identity, committed admission, comparison, receipt and original reply correlation intact. Independently read committed state to check every released verifier and session. Exercise T192 and T189 against that same committed projection.
- [ ] Exercise signer and viewer, an unequal result followed by success with the T212 retry expiry earlier than the original T162 bundle deadline, exhausted attempts, duplicate operation, changed authority, forced rollback and lost commit response. Check the actual resulting counts, including the T10 verified event linked to the successful assignment and receipt. Verify the resulting chain and deny changed or missing events. No denial charge without completed inequality and no cookie or replacement tab after lost correlation. Use only isolated network-free synthetic material with fixed failure labels and no raw logs.
- [ ] Keep verification in the existing hosted suite. Document how the test transport, owner fixtures and role boundaries differ from deployment. List outstanding T88 and T113 qualification.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Run the complete synthetic verification exchange against isolated PostgreSQL.

- todo — Check committed verification evidence and session release together against isolated PostgreSQL.

- todo — Check the original verification reply and T10 evidence with a shorter T212 retry lifetime.

- in_progress — Exercise the actual T194 worker and T198 transaction against the T177 harness. Include shorter retry expiry, committed projections and event-chain checks.

- in_review — PR #603 at 2692c6f. Hosted run 52692898579 passed. Independent review assigned. Check the synthetic PostgreSQL worker exchange, T212 deadline and exact T10 evidence.

- in_review — APPROVE. Round 1 on PR #603. Round 1 approved. Verified both families, earlier retry deadline and T10 chain against committed state. T88 and T113 qualification still required.

- done — PR #603 squash-merged at 7894e99. Round 1 approved. Verified both families, earlier retry deadline and T10 chain against committed state. T88 and T113 qualification still required.
