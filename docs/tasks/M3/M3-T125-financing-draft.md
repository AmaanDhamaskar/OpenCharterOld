# M3-T125 Guard the optional financing draft in the worker graph

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T125-financing-draft |
| Base | milestone/M3 |
| Depends on | T22, T25, T28, T88, T104, T115 |
| Requirements | EQ-14, EQ-16, AG-2, AG-6, AG-7 |
| Security-sensitive | yes |

## Goal

Implement the worker half of T47. Let a configured drafting model propose the same editable fields as the offline interpreter for an explicitly submitted simulation question.

## Scope

Internal assistant and model modules in packages/agent/src and apps/worker/src/agent, their focused tests and docs/agent-drafts.md. Preserve existing public contracts. Leave HTTP, checkpoint storage, web, evaluations and shared browser fixtures to their own tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T22 metered guarded drafting on the T28 and T88 simulation path only after T25 validates the complete question. Pass bounded question text and separate fixed instructions only. Require the exact offline fields including blanks. Reject extra data, unknown terms, computed answers, links and tool instructions. No provider arithmetic, posting or tool choice.
- [ ] Preserve disabled and offline behavior, explicit confirmation, live grant checks, cancellation and budget limits. Treat failures safely. Keep T104 history and T115 verification deterministic without calling a model on verification or completed checkpoint recovery.
- [ ] Test the integrated path with disabled and mocked settings, valid and malformed drafts, malicious input and output, revoked authority, budget exhaustion and recovery. Verify that no ledger writes occur.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Split T47 to review guarded worker dispatch separately from simulator integration.

- in_progress — Implement and test the guarded draft within the existing assistant graph.

- in_review — PR #363 at 5d70e58. Hosted run 51734070699 passed. Independent review assigned. Verify authority, budget enforcement, offline agreement and checkpoint recovery.

- changes_requested — Round 1 on PR #363. Fix 1 queued. Align draft instructions with the exact percentage string and cover trailing fractional zeros via a mocked provider.

- changes_requested — Fix 1 assigned at 5d70e58. Match the offline parser's percentage formatting in fixed instructions. Test a mocked 12.00% minimum and preserve exact field comparison.

- in_review — PR #363 at e15fcaf. Hosted run 51742875243 passed. Independent review assigned. Recheck exact percentage preservation in the instructions and provider test.

- in_review — APPROVE. Hosted run 51742875243 passed. Round 2 approved. Drafts require exact offline agreement and human confirmation. Tested preserved percentage precision and deterministic recovery.

- done — PR #363 squash-merged at 5f820a2. Round 2 approved. Drafts require exact offline agreement and human confirmation. Tested preserved percentage precision and deterministic recovery.
