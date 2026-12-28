# M4-T115 Route built-in signing operations and verify committed receipts

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T115-signing-builtin-provider |
| Base | milestone/M4 |
| Depends on | T12, T88, T98 |
| Requirements | SIG-1, SIG-2, SIG-6, SIG-7, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Implement the internal built-in SigningProvider with separate bindings for authenticated operation handlers and independent verification of local receipts.

## Scope

Private modules and tests under packages/signing/src/provider/ and docs/signing-provider.md. Use T12 unchanged, T88 and T98. No public exports, external provider, user configuration change, Agent tools, production transport, database access or issuance.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Implement all five T12 methods. Restrict selection to the built-in provider and reject unapproved or missing configuration before private lookup. Bind a trusted lane and company separately from each untrusted operation. Parse and snapshot exact closed operation references and reject cross-tenant or wrong-kind calls before invoking handlers. Model the private, independently authorized T88 command boundary explicitly. No caller-provided authority, arbitrary action name, recipient, bytes, keys or approval flag.
- [ ] Use T12 result checks on every method. Resolve any success against an independent committed local receipt for the exact operation and principal under current access. Refuse mismatches, stale grants and missing evidence. Keep ambiguous attempts and malformed replies from authorizing a retry. Never silently repeat an effect. Keep status and recovery read-only. Document which checks require transactional enforcement at the effect boundary.
- [ ] Exercise realistic scoped handlers on synthetic persisted state, including both send kinds, delivery uncertainty, revocation, full-set finalization, committed recovery after response loss, wrong scope and stale and absent decisions. Verify dispatch counts and exact method selection, malformed results and failures, input mutation, revoked access and no private details in results. Leave no network or database entry point.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use T98 reconciliation and T12 receipt verification. Keep live transport and authority in their dedicated handlers.

- in_progress — Implement the private T12 provider with T88 scoped handlers and independent committed receipt checks. Keep transport disabled.

- in_review — PR #530 at 642fb5f. Hosted run 52306608566 passed. Independent review assigned. Check all five T12 methods, access binding, independent receipts and recovery after response loss.

- in_review — APPROVE. Hosted run 52306608566 passed. Round 1 approved. Built-in T12 routing verifies committed receipts. T88 live command and T98 transport bindings still required.

- done — PR #530 squash-merged at 199647f. Round 1 approved. Built-in T12 routing verifies committed receipts. T88 live command and T98 transport bindings still required.
