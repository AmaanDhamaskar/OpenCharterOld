# M3-T44 Read and decide exact action proposals on the server

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T44-approval-server |
| Base | milestone/M3 |
| Depends on | T14, T15, T39, T76 |
| Requirements | AG-5, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Serve a bounded approvals inbox with exact human decision and recovery commands.

## Scope

apps/web/lib/agent/approvals, tests and docs/agent-approval-server.md. No direct execution, worker credential or inbox rendering.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Authorize current admin and tenant before loading or deciding exact pending records. Verify all inputs, effect, initiator, expiry, revision and evidence against the reviewed state. Implement approve, reject and replacement through the guarded database routines with committed receipt checks. Recover lost responses via lookup without deciding a newer proposal.
- [ ] Test nonadmins, changed grant and company, mismatched evidence, hostile references, stale state, rejection, edit, revoked authority and rollback responses. Distinguish approved, executed, rejected, superseded, expired and unavailable results.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Keep all effect authorization outside the model path.

- todo — Also depends on M3-T76. T14 exposes review and decision calls only. T44 needs authorized enumeration and an independent committed receipt read. Serialize this migration before T71.

- in_progress — Use the original live admin session, exact T14 review and T76 receipt lookup. Preserve the separate approval required for edited replacements. Keep proposals and references inert and deny expired or revoked access.

- in_review — PR #313 at 92562ad. Hosted run 51580023756 passed. Independent review assigned. Check exact T14 and T76 request and receipt binding, timestamps, revocation and recovery of the edited evidence.

- changes_requested — Round 1 on PR #313. Queue fix 1 after T100. T76 omits historical proposal and replacement evidence needed to verify an exact committed edit.

- changes_requested — Fix 1 queued. Integrated T100 and T96 at 9a788dd with the task diff unchanged. Verify the entire T14 review and edit binding using the new 04820 receipt on all outcome paths.

- changes_requested — Fix 1 assigned at 9a788dd. Use T100 read_agent_action_receipt. Verify every submitted T14 field and replacement evidence on all decision and recovery paths, even after replacement rejection or expiry. Do not rely on the pending list for historical receipt identity.

- in_review — PR #313 at 9ddd1a6. Hosted run 51599921999 passed. Independent review assigned. Round 2 checks exact T100 historical receipt binding including both grants, original and edited evidence, on all decision paths.

- in_review — APPROVE. Hosted run 51599921999 passed. Round 2 approved. Admin server verifies the full T14 snapshot and exact edited evidence through T100, including rejected, executed and expired replacements.

- done — PR #313 squash-merged at 520f19a. Round 2 approved. Admin server verifies the full T14 snapshot and exact edited evidence through T100, including rejected, executed and expired replacements.
