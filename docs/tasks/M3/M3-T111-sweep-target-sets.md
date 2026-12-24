# M3-T111 Restrict integrity detection to the exact selected transaction set

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T111-sweep-target-sets |
| Base | milestone/M3 |
| Depends on | T33, T35, T57, T72, T95 |
| Requirements | AG-3, AG-4, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Support an event batch that selects zero or more transactions across one complete ledger snapshot. Preserve the existing full scan and single transaction behavior.

## Scope

Internal packages/agent/src/sweeps integrity detection, coordinate and graph tests, docs/sweep-graphs.md. No new public exports, no arithmetic, database or worker changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Allow the trusted T57 adapter to pass exactly the selected row IDs. Distinguish an explicit empty set from a full scan. Reject duplicate, unknown, invalid, excessive or conflicting selections. Keep the entire OCF index and shared instrument analysis. Check selection before producing findings and applying the findings limit. No unselected transaction can cause an explanation or filing.
- [ ] Test real T33, T95 and T35 behavior on synthetic single and multi-posting and document targets with shared instruments, ineligible records, an empty target set, changed selections at recovery and malformed sets. Verify no off-target source lookup or emission and keep current behavior for complete sweeps.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T33 only accepts a single target. T57 returns an entire ledger with per-transaction selection flags even for empty or multi-target jobs.

- todo — Follow T57 review round 1. Carry its redacted instrument eligibility through T33, T95 and T35. Suppress unsupported instrument findings before preview without losing other eligible findings. Verify an unrelated finding can still file.

- in_progress — Implement exact T57 selections and respect protected instrument eligibility in T33, T95 and T35. Keep other eligible findings.

- in_review — PR #331 at 03d79e6. Hosted run 51634432597 passed. Independent review assigned. Verify T57 multi-target and empty selections, protected instruments, independent consent findings and changed targets at recovery.

- changes_requested — Round 1 on PR #331. T95 parses off-target review pages before comparing document and version IDs.

- changes_requested — Fix 1 assigned at 03d79e6. Limit the T95 coordinate helper to matching document and version before reading reviewPages. Guard the entire off-target field in the regression.

- in_review — PR #331 at 2e221af. Hosted run 51637788029 passed. Independent review assigned. Round 2 verifies T95 filters by document and version before reading any off-target pages.

- in_review — APPROVE. Hosted run 51637788029 passed. Round 2 approved. Verified multi-target and empty selections, protected sources, independent consent findings and T95 checks before accessing review pages.

- done — PR #331 squash-merged at 12c47d3. Round 2 approved. Verified multi-target and empty selections, protected sources, independent consent findings and T95 checks before accessing review pages.
