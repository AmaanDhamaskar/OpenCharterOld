# M4-T180 Run a guest start through the checked PostgreSQL transaction

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T180-signing-start-driver |
| Base | milestone/M4 |
| Depends on | T113, T123, T156, T167, T179 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Implement the T167 commit adapter for the T179 command using the qualified driver path. Exercise the full operation over a controlled synthetic transport before live role integration.

## Scope

Private modules and protocol tests in apps/worker/src/signing/ and docs/signing-transaction.md. Reuse T113 and T123, including the module-owned synthetic transport. No SQL, public API, general callback for arbitrary SQL, external transport, credential configuration or lane activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Connect T167 through its real adapter interface. Keep T123 evidence and the exact pre- and in-transaction profile checks before any private bind. Allow only the fixed T179 operation in this path. Verify the complete protocol, statement evidence, fixed reply and exact connection identity. Preserve the original T113 operation and fixture protections.
- [ ] Release the exact T167 confirmation once and only after the matching COMMIT command tag and idle ReadyForQuery. Check cancellation and bounded deadlines on every path. Roll back when safe, close the physical connection and clear owned buffers. Treat lost commit outcomes as unknown. No automatic retry, recovery cookie or unconfirmed release.
- [ ] Use the real pinned driver and T155 proofs. Exercise both admitted families, exact Bind bytes, maximum sizes, malformed and unexpected replies, disconnect and cancellation before and after commit, rollback, teardown and a stale or altered session profile. Verify the broker cookie and tab reply remain withheld on every unconfirmed path. Keep assertions data-free. Document live qualification requirements.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Run the exact T167 confirmation path on the pinned driver before live role qualification.

- in_progress — Run the T167 start operation over T123 with real driver framing and independent T113 commit evidence.

- in_review — PR #589 at 246f471. Hosted run 52622813620 passed. Independent review assigned. Check workload-specific profile validation, fixed wire frames, deadlines and the original confirmation.

- in_review — APPROVE. Round 1 on PR #589. Round 1 approved. The checked driver confirms an original start only after COMMIT and idle readiness on the qualified synthetic connection.

- done — PR #589 squash-merged at a596aca. Round 1 approved. The checked driver confirms an original start only after COMMIT and idle readiness on the qualified synthetic connection.
