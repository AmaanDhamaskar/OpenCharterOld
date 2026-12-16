# M3-T15 Execute an approved obligation closure exactly once

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T15-execute-closure |
| Base | milestone/M3 |
| Depends on | T14 |
| Requirements | AG-5, AG-6, AG-9, REC-7, REC-10 |
| Security-sensitive | yes |

## Goal

Apply the authorized Compliance effect in a single database transaction, including the execution receipt and audit.

## Scope

Migration 04500, role and operation tests, docs/agent-closure.md. Only the approved closure path. Preserve the existing direct human workflow and established history semantics.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Worker-only, explicit tenant and exact action binding. Under locks check the run, unconsumed recorded approval, expiry, original and current actor and approver grants and active accounts, obligation revision, evidence identity and eligibility. Complete only the recorded open obligation with the reviewed evidence. Atomically commit completion, history, audit and immutable execution identity. Check duplicates by exact receipt, with no fresh effect.
- [ ] Test direct calls for pending, rejected, superseded, expired and fabricated actions, cross-company and anonymous access, change after approval, stale evidence, already completed obligations, loss and restoration of authority, rollback and ambiguous retry. All new storage must pass RLS and operation tests for each role.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Provide a database-enforced exit test target independent of UI or model behavior.

- in_progress — Exclusive migration 04500. Enforce one execution per exact approval with fresh checks under lock, durable evidence and a committed retry receipt. Include the related docs/agent-decisions.md clarification from the T14 review about stale retries.

- in_review — PR #278 at 05b0638. Hosted run 49705314418 passed. Independent review assigned. Check authorization under locks, expiry, time of use, effect and event atomicity, receipts, direct denials and journal RLS.

- in_review — APPROVE. Hosted run 49705314418 passed. Round 1 approved. Migration 04500 passed direct denials and rollback tests. Exact retries return the original execution receipt without another closure. T16 exercises contention.

- done — PR #278 squash-merged at 99f8a93. Round 1 approved. Migration 04500 passed direct denials and rollback tests. Exact retries return the original execution receipt without another closure. T16 exercises contention.
