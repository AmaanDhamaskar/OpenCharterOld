# M0-T14 Keyboard focus through popover and toast dismissal

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T14-toast-focus |
| Base | milestone/M0 |
| Depends on | T06 |
| Requirements | ROLE-2, ADM-6 |
| Security-sensitive | no |

## Goal

Make keyboard dismissal of an accessible notification reliable. On the full integrated CI-mode run based on 3193f1a the test at packages/ui/e2e/components.spec.ts:203 found the Dismiss notification button inactive after F8 and two Tabs. In twenty targeted reruns I did not reproduce the failure. The independent T13 reviewer then reproduced the same failure at line 210 during a full run. Investigate the focus transitions, including the preceding popover and its return focus, before changing a test.

## Scope

Only packages/ui/e2e/components.spec.ts and if required the relevant toast or popover fixture or implementation in packages/ui. Do not change T13 selection checks, the application, Docker or CI.

## Acceptance criteria

- Determine whether the underlying control or the sequence of test actions causes the failure. Exercise keyboard dismissal via F8 and Tab through the real focus path. Preserve the final focus assertion and confirmation that the notification disappears.
- Use observable focus or visibility conditions. No arbitrary sleeps, repeat-until-green, retries, skipped assertions or programmatic focus that bypasses the interaction.
- Run the scenario repeatedly with retries off, the whole UI suite, lint, type checks and unit tests. Report any evidence of a product defect separately from test behavior.
- Ports 3400, 3401 and 3416 may be busy with authentication checks. Use a scratch copy with alternate ports when needed.

## Log

- in_progress — Executor assigned after two integrated runs independently failed on toast focus. T13 owns the unrelated select test at the top of the file.

- in_review — PR #14 at 8b66a72. Reproduced late popover focus restoration, then 30 targeted runs and a combined T13 suite passed. Fresh review assigned.

- in_review — APPROVE. The reviewer reproduced the delayed popover callback and verified 30 repetitions with retries disabled, plus both smoke checks and all 24 UI tests.

- done — PR #14 squash-merged. The reviewed keyboard paths now wait for focus without sleeps or retries.
