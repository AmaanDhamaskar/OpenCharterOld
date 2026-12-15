# M3-T02 Define the first agent tool permissions and run scope

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T02-agent-grants |
| Base | milestone/M3 |
| Depends on | none |
| Requirements | AG-1, AG-2, AG-3, AG-5, AG-6, ROLE-4 |
| Security-sensitive | yes |

## Goal

Derive a fixed, least-privilege tool set from a verified actor, company, workspace and explicit task before reading untrusted material.

## Scope

packages/core/src/agent-grants.ts, its tests, packages/core/src/index.ts and docs/agent-grants.md. Reuse existing role and workspace helpers. No session parsing, SQL, agent runtime or direct invocation.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Define strict Zod schemas and a typed read, draft and effectful catalogue. Cover scoped Equity cap-table reads and simulation drafts, nonprivileged vault reads, Compliance obligation reads and proposals to close with evidence. Distinguish proposing from deciding and executing. No model-callable approval, execution, sending or unrestricted lookup. Constrain scheduled sweeps to the authorized, read-only detection scope and each interactive run to its chosen workspace.
- [ ] Require trusted tenant, user and exact current membership identity and version. Apply existing role restrictions including explicit operator scopes and the holder-only boundary. Reject unknown properties and mixed scopes, defend against prototype keys and mutations of caller data or returned permissions, and document where live authority must be rechecked. Test a full allow and deny matrix including guest, missing scope, privileged input and cross-company cases.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Fix the maximum authority of a run independently of model or tool output.

- in_progress — Assigned run grant matrix and scoped tool catalogue. Check every role against current application access.

- in_review — PR #249 at 24a673b. Hosted run 49651145311 passed. Independent review assigned. Review the effective scopes of each role, immutable grant bindings and proposal-only authority.

- changes_requested — Round 1 on PR #249. Model-facing parsing includes closure proposals and scheduled detectors. Require a deliberate human selection and deterministic worker-only detection.

- changes_requested — Fix 1 assigned at 24a673b. Separate model-callable reads and drafts from trusted proposal and schedule permissions. Test denials even on eligible runs.

- in_review — PR #249 at 9f0e19d. Hosted run 49655486002 passed. Independent review assigned. Round 2 covers the revised model parser and trusted proposal and detection paths.

- in_review — PR #249 at 9f0e19d. Independent round 2 reassigned after workspace restart interrupted the verdict.

- in_review — APPROVE. Hosted run 49655486002 passed. Round 2 approved. Model calls are limited to granted reads and drafts. Only trusted paths can accept closure selections and run scheduled detectors.

- done — PR #249 squash-merged at 35ca517. Round 2 approved. Model calls are limited to granted reads and drafts. Only trusted paths can accept closure selections and run scheduled detectors.
