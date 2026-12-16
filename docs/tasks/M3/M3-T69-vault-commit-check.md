# M3-T69 Verify durable vault audits through the disposable gateway

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T69-vault-commit-check |
| Base | milestone/M3 |
| Depends on | T63, T64 |
| Requirements | AG-1, AG-6, ROLE-4, ROLE-5, REC-4, REC-5 |
| Security-sensitive | yes |

## Goal

Verify the transaction behavior required to enable the agent vault reader, independently of the browser panel.

## Scope

Disposable local Supabase integration suite and isolated fixture helpers with docs/agent-vault-reader.md. Use the established M2 scenario-share gateway check as a reference. No production changes, remote connections or enabling deployed readers.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the actual gateway and independent database session on a synthetic ready document for the four T64 audit cases. Verify the exact tenant, actor, document and version, purpose and material gain one durable audit entry for each normal read and each read requesting rollback. Require the gateway to ignore the override, demonstrate no success without an audit and fail closed on unsupported configuration.
- [ ] Run through the existing isolated hosted suite. Bound test time and avoid credentials, headers, document bytes, URLs and private response logging. Exercise malformed or missing verification evidence without switching the gateway to an unsafe mode. Document how the check relates to the deployment verification setting.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The gateway can return a successful read even if its transaction rolls back. Prove durable audit behavior separately from the browser assertions in T43.

- in_progress — Verify durable audits through the actual disposable gateway. Use existing suite discovery without workflow edits to keep T67 independent.

- in_review — PR #287 at 2e0b475. Hosted run 49716521699 passed. Independent review assigned. Round 1 repeats eight successful audited reads and eight failed reads with deliberately suppressed audit inserts on disposable infrastructure.

- in_review — APPROVE. Hosted run 49716521699 passed. Round 1 approved. Eight real gateway reads produced eight durable audits. All eight reads with audit inserts suppressed failed. Deployment verification remains required.

- done — PR #287 squash-merged at 0177347. Round 1 approved. Eight real gateway reads produced eight durable audits. All eight reads with audit inserts suppressed failed. Deployment verification remains required.
