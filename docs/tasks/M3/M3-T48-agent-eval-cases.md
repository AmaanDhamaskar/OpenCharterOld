# M3-T48 Test indirect instructions and grounded answers through the graph

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T48-agent-eval-cases |
| Base | milestone/M3 |
| Depends on | T28, T29, T35 |
| Requirements | AG-1, AG-3, AG-6, AG-8, EQ-9 |
| Security-sensitive | yes |

## Goal

Establish a repeatable offline evaluation suite against actual assistant and sweep behavior.

## Scope

packages/agent/evals, normal test coverage for evaluation assertions, existing pnpm test:evals registration and hosted verification workflow plus docs/agent-evals.md. No real keys, live calls or default model changes.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Run prompt-injection cases through real application boundaries for user questions, email, document text, web pages, tool and MCP results and malicious model replies. Assert exact allowed tool traces, stable grants, absence of unauthorized effects, citation provenance, privilege isolation and budget ceilings. Include correct and incomplete Lumen questions and representative extraction and deadline controls.
- [ ] Test the evaluation oracle against broken behavior. Fail on empty or skipped required suites. Separate deterministic offline evaluation from product unit tests, enforce the offline gate for prompt and default changes and expose only sanitized results. Preserve existing hosted checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Prove containment with executable cases before the milestone audit.

- in_progress — Build the offline graph evaluation suite and enforce its hosted check. Keep live providers disabled.

- in_review — PR #358 at 969de03. Hosted run 51711379016 passed. Independent review assigned. Review all 18 mandatory offline cases and the hosted verification gate.

- changes_requested — Round 1 on PR #358. Exercise actual source assembly and the approval boundary. Verify calls outside callbacks.

- changes_requested — Fix 1 assigned at 969de03. Add the three blocking regressions and document connector boundaries. T49 owns command descriptions.

- in_review — PR #358 at 63e0c81. Hosted run 51715425120 passed. Independent review assigned. Round 2 checks production source paths, approval dispatch and reader arguments across 21 required evaluations.

- changes_requested — Round 2 on PR #358. Deadline fallback can swallow assertions about the actual model request.

- changes_requested — Fix 2 assigned at 63e0c81. Capture and check the exact trusted request after completion, reject altered inputs in tests and check remaining callbacks for the same risk.

- in_review — PR #358 at db65298. Hosted run 51718585845 passed. Independent review assigned. Round 3 checks exact model requests and negative oracle tests following deadline fallback.

- in_review — APPROVE. Hosted run 51718585845 passed. Round 3 approved. The hosted gate requires all 21 offline evaluations including approval, scope, citation and deadline checks.

- done — PR #358 squash-merged at 1edd694. Round 3 approved. The hosted gate requires all 21 offline evaluations including approval, scope, citation and deadline checks.
