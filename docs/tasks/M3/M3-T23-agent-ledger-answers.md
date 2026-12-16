# M3-T23 Answer capitalization questions from a verified ledger

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T23-agent-ledger-answers |
| Base | milestone/M3 |
| Depends on | T02, T12 |
| Requirements | AG-1, AG-2, EQ-9, EQ-16 |
| Security-sensitive | yes |

## Goal

Provide a deterministic read skill for dated capitalization with evidence sufficient to check each answer.

## Scope

Internal packages/agent/src/skills/ledger modules and docs/agent-ledger-answers.md. Read the existing Equity server APIs. No new equity arithmetic, model access, database or production transport.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Require a verified authorized complete revision, inclusive date and grant from the trusted reader. Support total outstanding, fully diluted and holder or class questions. Use existing engine values only. Bind citations to the company, revision, cutoff and exact OCF lines contributing to each answer. Select subjects using trusted context. Never resolve a model-supplied ID or infer missing facts.
- [ ] Test the 10,000,000-share Lumen answer against independently known source lines. Cover multiple holders, empty, incomplete or invalid ledgers, hostile names, changed revision, unauthorized scopes and requested dates. Bound evidence, return an incomplete result when support cannot be proved and keep presentation text separate from trusted fields.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Ground the M3 cap table exit test in actual Equity records.

- in_progress — Implement deterministic ledger answers with verified revision, grants and OCF line citations. Reuse the equity engine without new arithmetic.

- in_review — PR #261 at ff1d17c. Hosted run 49678855269 passed. Independent review assigned. Review engine-only answers, exact citations, date selection and incomplete reads.

- changes_requested — Round 1 on PR #261. Cited rows can omit replay dependencies. The former bridge holder has a verified zero balance. Fix 1 queued for the next free executor.

- changes_requested — Fix 1 assigned at ff1d17c. Check replay of cited records with the original Equity engine at the cutoff. Verify zero outstanding for a known stakeholder after the final repurchase, with before and after tests and no arithmetic outside Equity.

- in_review — PR #261 at 19c406d. Hosted run 49683295168 passed. Independent review assigned. Round 2 checks citation replay, holder zero balances and the evidence cap.

- in_review — APPROVE. Hosted run 49683295168 passed. Round 2 approved. Replayed cited rows, verified the former holder's zero balance after repurchase, reconciled 10M diluted shares and confirmed the evidence cap.

- done — PR #261 squash-merged at 28fed0f. Round 2 approved. Replayed cited rows, verified the former holder's zero balance after repurchase, reconciled 10M diluted shares and confirmed the evidence cap.
