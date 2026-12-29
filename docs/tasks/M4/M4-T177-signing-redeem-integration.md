# M4-T177 Exercise the first code worker against isolated PostgreSQL

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T177-signing-redeem-integration |
| Base | milestone/M4 |
| Depends on | T93, T155, T159, T163, T166, T167, T172, T173, T176 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Exercise the full synthetic worker-to-database exchange for the first code, from a committed start through assignment. Demonstrate that only the winning operation can release tab proofs.

## Scope

Network-free tests under scripts/db/ and supabase/tests/isolated/, focused fixture helpers under packages/signing/src/guest-redemption/ if needed and docs/signing-redeem-admission.md. Use existing isolated CI and migrations only. No new roles outside disposable tests, service activation, production driver, external delivery or live secrets.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T93's verified image, actual migrations and the T163 fixture with prior committed invitation dispatches. Prepare both sign and view credentials with fresh per-run T13 material, T166 commands, T167 start and T155 bindings. Read the exact T173 hint and exercise real T172 and T176 against T163 using the same isolated physical transaction. Keep synthetic authority and commit observations clearly separate from production qualification. Use bounded private channels, fixed diagnostics, no secret arguments or persisted bearer material and unconditional teardown.
- [ ] Verify a committed conversion returns the original tab's correct code-entry commands. Match T13, T155, charged meter, work receipt and original authorization. Check rollback and lost confirmation, deadline equality and crossed flow and company. Race two actual worker submissions using deterministic observed database waits and prove one commit, one charge and no release to the loser. Retain the SQL-only races and ensure deployed login, driver, ingress, recovery, dispatch and session release stay disabled.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify worker and real PostgreSQL projections together before any guest deployment.

- in_progress — Exercise the real worker and disposable PostgreSQL exchange, including simultaneous submissions and lost confirmation.

- in_review — PR #572 at 7cc6795. Hosted run 52518187868 passed. Independent review assigned. Review the isolated first code exchange, observed contention and commit evidence. CMS 52518187998 passed.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #572. The transaction drain masks early response delivery in the race fixture.

- changes_requested — Fix 1 assigned at 7cc6795. Observe the actual redemption response while commit is held, and drain separately on every exit.

- in_review — PR #572 at d5dbdc5. Hosted run 52524717816 passed. Independent review assigned. Round 2 checks response timing independently of cleanup. CMS 52524717877 passed.

- in_review — APPROVE. Round 2 on PR #572. Round 2 approved. One committed issuance under contention, no early response and no proof release after lost confirmation.

- done — PR #572 squash-merged at dacadf7. Round 2 approved. One committed issuance under contention, no early response and no proof release after lost confirmation.
