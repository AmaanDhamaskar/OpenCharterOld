# M3-T133 Verify history resources and run state in one database snapshot

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T133-history-release-snapshot |
| Base | milestone/M3 |
| Depends on | T105, T123, T127, T130 |
| Requirements | AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Close the T106 round 2 race. A final worker request must jointly establish the live grant, journal head, status, committed read audit and freshness of the relevant sources or decisions.

## Scope

One new migration 05230 under supabase/migrations, isolated SQL tests in supabase/tests and docs/agent-history-release.md. Service-only scoped RPC for T106. Reuse T105 locking and independent audit confirmation and T123 receipt logic. No applied migration edits, grants to users, new persistent storage or worker edits.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Pin exact T105 viewer, company, interactive task, workspace, membership version, run registration, committed audit, head and status. Make the final resource checks in one coherent snapshot with authority and head protected through the check. Account for waits, expiry, replacement decisions and concurrent changes. No effects or invocation.
- [ ] Provide a strict bounded contract so T106 can compare verified resource state at handoff. Cover current nonprivileged Vault versions and review state, Equity revision, exact or filtered manual Compliance obligations including changed list membership, and complete T123 closure receipts including edits, execution and expiry. Handle drafts, incomplete answers and empty or interrupted prefixes without exposing unverified references. T127 still checks actual decrypted evidence. Prefer exact immutable identities or small state summaries to passing any content. Return no document contents, session IDs or keys.
- [ ] Prove denial for other roles, companies, revoked grants, wrong binding, head, status, unconfirmed audit and changed resources or receipts with unchanged journal. Test valid reads and bounded input. Document exact request and response limits, ordering, privilege assumptions, and T106 integration steps. No live systems.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T106 round 2 showed sequential resource and manifest checks leave a race. The final database snapshot must reconcile both.

- in_progress — Migration 05230 for one scoped release snapshot after independent audit confirmation. T106 fix 2 waits for its contract.

- in_review — PR #374 at 11072c1. Hosted run 51780801487 passed. Independent review assigned. Migration 05230 verifies the audited head and release-time resource state. Compliance lists above 256 matching obligations fail closed.

- changes_requested — Round 1 on PR #374. The rollback tests do not isolate wrong-workspace denial or exercise a real committed audit and lock waits.

- changes_requested — Fix 1 assigned at 11072c1. Use the disposable scripts/db concurrency harness for a committed T105 audit, resource change and expiry through lock waits. Isolate workspace denial and clarify Vault selectors.

- in_review — PR #374 at fbe438d. Hosted run 51785885611 passed. Independent review assigned. Round 2 exercises an independently committed audit, two observed lock waits and a ready wrong-workspace version.

- in_review — APPROVE. Hosted run 51785885611 passed. Round 2 approved. Verified a committed audit, stale source and expiry denial after lock waits, and a ready Vault version in a different workspace.

- done — PR #374 squash-merged at 6692a02. Round 2 approved. Verified a committed audit, stale source and expiry denial after lock waits, and a ready Vault version in a different workspace.
