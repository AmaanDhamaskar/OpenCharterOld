# M3-T136 Bind the selected dismissal reason to the audited finding version

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T136-finding-dismissal-reason |
| Base | milestone/M3 |
| Depends on | T46, T89, T90, T97 |
| Requirements | AG-4, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Enforce the finding card requirement from DESIGN.md at the database boundary and keep the selected reason with the immutable dismissal audit.

## Scope

One new migration 05240, relevant SQL and concurrency tests, T97 server dismissal operation and T46 confirmation integration, focused tests and finding documentation. No edits to applied migrations or new permissions. Keep T89 access protections and receipt checks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use only the explicit bounded choices offered by T46. Pass the selected reason to the database with company, live authority, finding and material version. Reject absent, malformed or unknown reasons before mutation, including direct authenticated calls through the former signature. Do not store free text or source details. Preserve prior audit rows without inferring a reason.
- [ ] Commit the reason in the same immutable audit entry as the exact dismissal. Bind confirmation to that reason. Identical retries return the original receipt and write once. A conflicting retry cannot change the reason or claim confirmation. Verify changed versions, revocation, tenant and role denial, reason validation, duplicate suppression and concurrent dismissal. Preserve dismissal independence from approvals and effects.
- [ ] Update the T46 confirmation copy and coverage to reflect the audited choice. Document deployment order and behavior for pre-migration dismissals.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T46 identified a gap between the required reason in DESIGN.md and the T89 receipt. Persist only the explicit choice and reject attempts to omit it.

- in_progress — Use migration 05240 and T97 to require the selected reason and confirm it against the same immutable dismissal audit. Preserve T46 ordered sweep tests.

- in_review — PR #380 at 6c573dd. Hosted run 51804114285 passed. Independent review assigned. Migration 05240 and the web server verify the exact audited reason for both new dismissals and replays. Older audit rows remain unchanged.

- in_review — APPROVE. Hosted run 51804114285 passed. Round 1 approved. Migration 05240 binds the selected reason to the exact finding version. Replays require a matching immutable audit. Historical dismissals keep their original scope.

- done — PR #380 squash-merged at faf0493. Round 1 approved. Migration 05240 binds the selected reason to the exact finding version. Replays require a matching immutable audit. Historical dismissals keep their original scope.
