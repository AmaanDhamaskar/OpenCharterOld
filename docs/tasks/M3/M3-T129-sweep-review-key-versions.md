# M3-T129 Accept exact Vault key versions in Equity sweep review receipts

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T129-sweep-review-key-versions |
| Base | milestone/M3 |
| Depends on | T112, T120, T122 |
| Requirements | AG-3, AG-4, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Keep the T112 Equity sweep evidence reader usable with the same valid PostgreSQL wrapped keys as Vault, T120 and T122.

## Scope

apps/worker/src/agent/journal/rpc-json.ts, sweep review transport or schema only as needed, focused tests, scripts/auth-browser-invocations.mts and docs/sweep-reader.md. No permission, migration, general wire limit or cryptographic changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Move the existing full-scale key fixture before reviewGateway in the T122 disposable gateway probe. Verify all four audited T112 instrument reads and the subsequent decision worker with the original keys. Preserve all earlier rollback and audit assertions.
- [ ] Support both exact JSONB wrapped key version integers including 1.0 and the maximum 16,383 fractional zeroes. Keep strict duplicate, malformed, fractional, rounded and unsafe value rejection. Preserve existing canonical integer rules for unrelated fields, event sequences and counters. Do not weaken access or evidence checks.
- [ ] Exercise valid full-scale versions and malicious or malformed replies through the sweep transport. Retain the existing response limits and exact charging, grant, fence and audit behavior.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T122 run 51738247568 failed with the full-scale key before the Equity review. Moving scaling after the review passes the gateway. T112 uses canonicalInteger for all review fields including wrapped_key.

- in_progress — Reproduce the full-scale key on T112 before the Equity review and verify the same version in decision recovery.

- in_review — PR #368 at b98907c. Hosted run 51757140285 passed. Independent review assigned. Real gateway exercised the same key at full decimal scale through Equity review and leased decision recovery.

- in_review — APPROVE. Hosted run 51757140285 passed. Round 1 approved. The disposable gateway verified the full-scale key through Equity review and decision recovery. Other review integers remain canonical.

- done — PR #368 squash-merged at ad838d4. Round 1 approved. The disposable gateway verified the full-scale key through Equity review and decision recovery. Other review integers remain canonical.
