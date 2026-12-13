# M0-T13 Reliable keyboard selection in the form controls suite

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T13-select-keyboard |
| Base | milestone/M0 |
| Depends on | T06 |
| Requirements | ROLE-2, ADM-6 |
| Security-sensitive | no |

## Goal

Resolve the failure from GitHub Actions run 49022316429, workspace job 150786631681. The first UI test opened Workspace role, pressed End then Enter and expected Counsel. Founder remained selected. The other 23 UI tests passed. Local runs were previously green.

## Scope

Inspect the Radix select focus behavior, test actions and submitted values. Limit changes to packages/ui/e2e/components.spec.ts and only if needed the Select in packages/ui/src/controls.tsx. No workflow, authentication, other web or database changes.

## Acceptance criteria

- Diagnose what the browser is waiting for and reproduce the failure or demonstrate the race under controlled scheduling.
- Assert keyboard focus and selection at meaningful steps. Preserve keyboard-only End and Enter, final value and form submission assertions. No arbitrary sleeps, retries or skipped assertions.
- Run the affected test repeatedly in Chromium, then the whole component suite, lint, typecheck and unit tests. Root smoke ports 3400 and 3401 are reserved. Use alternate ports in a scratch copy for smoke if needed.
- Orchestrator will rerun hosted CI on integration.

## Log

- in_progress — Executor assigned to diagnose and remove the keyboard timing failure before PR #6 can merge.

- in_review — PR #13 at e9526fb. Reproduced delayed option focus using the browser clock. Thirty consecutive runs passed with retries off. Fresh review assigned.

- in_review — APPROVE. Independent controlled focus delays confirmed the race. Twenty consecutive cases passed without retries. T14 tracks the separate toast failure.

- done — PR #13 squash-merged. Rerun hosted CI with the keyboard focus assertions.
