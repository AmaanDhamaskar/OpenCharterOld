# M4-T204 Recover a lost code reply through the real committed rotation

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T204-signing-continue-integration |
| Base | milestone/M4 |
| Depends on | T155, T166, T176, T177, T181, T183, T184, T185, T195 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Exercise the real continuation path against network-free PostgreSQL and prove that only the initiating tab can recover the current generation.

## Scope

Isolated synthetic tests in scripts/db/ and supabase/tests/isolated/ and docs/signing-code-continuation.md. Reuse T177 and the migration suite. No production connections, new dependencies, browser delivery, SMTP, deployment, grants or schema changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the real T166, T176 and T185 exchange with T183 and T184 on the T177 isolated fixture for both initial families. Discard a committed original response. Resolve the exact original tab’s retained source, authenticate under lock and confirm the fresh T155 bundle after commit. Discard that reply and recover a second time with a higher sequence. Check the exact four verifiers match the current SQL projection.
- [ ] Show repeated, crossed, expired, stale and uncommitted requests release nothing. Admit a valid successor through T195 and prove the source stays retired even when downstream work rolls back. Assert the exact unchanged challenge, metering, mail, receipt and journal counts. Cover real worker contention on two physical connections using observed waits and deterministic cleanup.
- [ ] Never store or log tab proofs, codes or raw private material. Use fixed failures, ephemeral per-run keys and bounded private channels. Preserve all existing tests. Document the remaining production role, transaction, browser and release checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Follow T185 with both original tab recovery and irreversible retirement under the SQL locks.

- in_progress — Exercise original-tab recovery after reply loss and a second committed rotation in the network-free T177 harness.

- in_review — PR #616 at 4aadc93. Hosted run 52756270509 passed. Independent review assigned. Check both families, real T177 contention, lost replies and permanent retirement after admission.

- in_review — APPROVE. Round 1 on PR #616. Round 1 approved. Both guest families recovered two lost replies, rejected stale concurrent work and preserved committed retirement through rollback.

- done — PR #616 squash-merged at d0b848a. Round 1 approved. Both guest families recovered two lost replies, rejected stale concurrent work and preserved committed retirement through rollback.
