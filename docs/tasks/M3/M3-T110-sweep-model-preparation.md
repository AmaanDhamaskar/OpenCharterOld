# M3-T110 Prepare only the fixed wording choices of a verified sweep

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T110-sweep-model-preparation |
| Base | milestone/M3 |
| Depends on | T02, T05, T22, T35, T56 |
| Requirements | AG-3, AG-6, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Let T99 prepare a provider attempt for a T35 explanation while preserving T22’s interactive-only registry and T02’s empty scheduled model tool list.

## Scope

Internal packages/agent/src/models/registry.ts and narrow internal helpers for immutable T35 choices, tests and docs/sweep-model-preparation.md. No new public exports, changes to providers, network dispatch, database writes or worker routes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Expose separate internal preparation to the existing T22 worker bridge for a live server-derived scheduled grant. Validate the exact task, enrollment and workspace, pinned settings, billing evidence, schema and operation. Permit only fixed T35 instructions, wording options and next step for that detector. Keep IDs, grants, credentials, evidence and arbitrary strings out of provider messages. No tool, interactive intent parser or selectable model route. Return a one-shot attempt for metering through T99.
- [ ] Test both detectors using existing adapters with mocked transport, including malformed inputs, cross-workspace substitution, unexpected instructions, disabled and unpriced models and unauthorized grants. Verify provider input contains only the allowed wording, existing interactive and scheduled isolation holds, and no preparation dispatches I/O. Document the model task choice and T35 fallback.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T22 bindModelPreparation explicitly requires interactive authority. A distinct preparation path avoids granting an interactive tool to a sweep.

- in_progress — Executor assigned the scheduled-only T35 preparation path for T99 with fixed options and no model tools.

- in_review — PR #328 at ae3e9f1. Hosted run 51618571105 passed. Independent review assigned. Verify drafting task selection, detector-specific wording and scheduled grant isolation.

- in_review — APPROVE. Hosted run 51618571105 passed. Round 1 approved. Scheduled preparation permits only the fixed T35 wording and a single metered drafting attempt without tools.

- done — PR #328 squash-merged at 35e6091. Round 1 approved. Scheduled preparation permits only the fixed T35 wording and a single metered drafting attempt without tools.
