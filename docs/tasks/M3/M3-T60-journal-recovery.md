# M3-T60 Verify complete history after worker restart

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T60-journal-recovery |
| Base | milestone/M3 |
| Depends on | T17, T59 |
| Requirements | AG-1, AG-5, AG-9 |
| Security-sensitive | yes |

## Goal

Let a fresh worker recover the expected event descriptors without persisting a user session, key or plaintext checkpoint.

## Scope

Worker journal modules, tests and docs/agent-journal.md. Use T59 metadata and T17 authenticated reads. No public transport or graph code.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Derive descriptors only from the current authorized journal manifest. Verify sequence continuity, run and grant, payload UUID and purpose, page completeness, stable prefix and the final committed head. Authenticate recovered ciphertext using trusted context. Bound the total work and time, with explicit failure on excessive or inconsistent history.
- [ ] Exercise a fresh worker with no prior receipts, empty and multipage history, lost append response, truncated or swapped replies, intervening appends, revocation, timeout, cancellation and wrong keys. Reject incomplete state without silently resuming from an older checkpoint. Document the integration for T27 and T50.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Supply a verified starting point to the graph and history viewer after restart.

- in_progress — Use the T59 pinned head and T17 protected session to authenticate the complete prefix after restart. Reject stale or partial state. Keep the private transport reusable for the worker.

- in_review — PR #273 at 318c17d. Hosted run 49697935689 passed. Independent review assigned. Verify pinned history, authenticated references, restart caps and authority through the final snapshot.

- changes_requested — Round 1 on PR #273. The ciphertext cap is checked after reading and parsing a full page.

- changes_requested — Fix 1 assigned at 318c17d. Bound the transport read with the remaining allowance, clarify response overhead separately and exercise cumulative multipage overflow with no references released.

- in_review — PR #273 at d394c86. Hosted run 49701537937 passed. Independent review assigned. Round 2 checks cumulative ciphertext and envelope bounds at the transport, complete recovery and authority before releasing references.

- in_review — APPROVE. Hosted run 49701537937 passed. Round 2 approved. Verified committed snapshot, live authority and every envelope. The multipage regression proves excess history is refused before decoding.

- done — PR #273 squash-merged at 2060644. Round 2 approved. Verified committed snapshot, live authority and every envelope. The multipage regression proves excess history is refused before decoding.
