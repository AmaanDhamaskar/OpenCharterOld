# M4-T214 Resolve an uncertain verification commit without replaying the request

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T214-signing-verification-recovery |
| Base | milestone/M4 |
| Depends on | T88, T112, T113, T123, T190, T194, T198, T199, T213 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Retain only the matched operation scope through an uncertain finish commit and resolve its private receipt once on another qualified connection.

## Scope

Private apps/worker/src/signing/ and packages/signing/src/guest-verification/ modules, tests under scripts/db/ and supabase/tests/isolated/ and docs/signing-verify-worker.md. No public export, network service, production activation, grants, migrations, mail or cookie issuance.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Connect T194 to T213 under T113. Pin the exact scoped tuple from a real locked prepare. After possible commit and uncertain acknowledgement close the original connection, discard all credentials and attempt only the bounded historical read on a different fresh qualified primary session. Keep the operation outside browser control. No recovery on missing correlation.
- [ ] Require the exact original pinned scope and T113 COMMIT and idle result for recovery. Absent, crossed, aborted, stale, unavailable or uncertain recovery remains unconfirmed. Keep the original generic failure with no tab proof or cookie even after successful historical lookup. Never re-enter verification, charge a second failure or enable a protected release.
- [ ] Exercise the T199 isolated harness for denial and session outcomes after losing acknowledgements. Include a COMMIT tag without ReadyForQuery, lost recovery, expiry and mismatches. Assert one comparison, one effect, exact session or charge counts and no secret or historical verdict in the response or diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check lost-commit handling through the real receipt path on a new connection.

- in_progress — Resolve the single T194 uncertain commit through T213 on a fresh qualified primary connection. Keep the public outcome unavailable.

- in_review — PR #622 at f738bcf. Hosted run 52794513547 passed. Independent review assigned. Verify exact historical scope and outcome handling after an uncertain commit. Check physical close, single comparison and fixed external denial.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #622. The worker and the T113 recovery driver were tested separately.

- changes_requested — Fix 1 assigned at f738bcf. Exercise the T194 pinned recovery request with actual T113 commit evidence in a single synthetic exchange through the fixed browser failure. Preserve the isolated PostgreSQL tests.

- in_review — PR #622 at 12a3503. Hosted run 52803796344 passed. Independent review assigned. Check one T194 through T113 exchange under commit uncertainty and the original generic failure.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #622. The joined wire test passes, but private resolution of each valid receipt lacks a direct positive assertion.

- changes_requested — Fix 2 assigned at 12a3503. Test the resolver’s two successful historical outcomes directly while preserving the joined exchange and denial controls.

- in_review — PR #622 at c4994b1. Hosted run 52813314630 passed. Independent review assigned. Recheck direct private resolution of both valid outcomes, joined transaction and denial paths.

- in_review — APPROVE. Round 3 on PR #622. Round 3 approved. Both exact historical outcomes resolve privately after a single original effect. The browser remains signed out of the attempted session.

- done — PR #622 squash-merged at eea0090. Round 3 approved. Both exact historical outcomes resolve privately after a single original effect. The browser remains signed out of the attempted session.
