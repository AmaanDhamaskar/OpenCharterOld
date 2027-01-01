# M4-T278 Reconcile the grant review with ordered verification and signature evidence

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T278-signing-grant-journal |
| Base | milestone/M4 |
| Depends on | T10, T89, T116, T198, T231, T234, T237, T249, T276 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Check committed recipient progress for the exact v2 binding and selected origin without allowing legacy operations to accept a grant. Support later private grant finalization and independent Equity evidence checks.

## Scope

Private recipient-stage, recipient-journal-progress and grant-specific modules and tests under packages/signing/src/ and docs/signing-stages.md. No public exports, changes to v1 behavior, effects, activation or SQL.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Reuse the T276 verified v2 projection, complete independently loaded origin and scoped inventory. Apply all T116 history and T231 checkpoint, chain and event checks to the exact verified snapshot. Keep existing v1 entry points fail closed on grant inputs. Reject unlinked, sealed, secure-send and Governance records on the grant path.
- [ ] For each committed signature reconcile independent T198 verification, T234 consent and T249 signature evidence with the exact journal and party assignment. Include verification operation, selected contact, principal, session, earlier consent, source commitment, order and unique receipt and evidence identities. Preserve the eligible serial or parallel stage and distinguish incomplete history from a complete signed prefix. Leave live checks, field verification and final publication separate.
- [ ] Use synthetic v2 fixtures and actual T10 journal encoding for both grant profiles. Cover partial and complete serial and parallel histories, crossed contacts, sessions, receipts, commits and tenants, altered or truncated journal, omitted verification, stale origin, repeated signer and wrong order. Verify v1 compatibility, bounded inputs, snapshot isolation and fixed failures.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Reconcile grant signers to committed verified sessions and the exact review journal.

- in_progress — Reconcile the v2 grant review with committed verification, electronic consent and signature events while preserving v1 boundaries.

- in_review — PR #669 at 05c9f74. Hosted run 53182280202 passed. Independent review assigned. Check both grant profiles, serial verification order, parallel progress and unchanged v1 behavior.

- in_review — APPROVE. Round 1 on PR #669. Round 1 approved. Both grant profiles reconcile the verified v2 journal, signer verification, consent and signature records, including predecessor signature before the next serial verification. Independent rerun 164699126216 passed.

- done — PR #669 squash-merged at e75eb21. Round 1 approved. Both grant profiles reconcile the verified v2 journal, signer verification, consent and signature records, including predecessor signature before the next serial verification. Independent rerun 164699126216 passed.
