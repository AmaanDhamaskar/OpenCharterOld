# M3-T80 Confirm trusted closure proposals in the private worker

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T80-closure-proposer |
| Base | milestone/M3 |
| Depends on | T02, T12, T13, T17 |
| Requirements | AG-5, AG-6, AG-9, REC-7 |
| Security-sensitive | yes |

## Goal

Give T29 an idempotent proposal operation separate from the model and from decisions or execution.

## Scope

apps/worker/src/agent/proposals, targeted tests and docs/agent-proposer.md. Use T13 via a fixed worker RPC. No graph, wire, migration, browser, execution or model changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require a deliberate selection validated by Core and the current interactive compliance_close grant. Bind the displayed revision, exact evidence pair and stable server-issued request UUID to that verified selection and run. Use independently verified session claims and recheck current authority at dispatch and before release. Never accept model instructions or arbitrary RPC parameters.
- [ ] Validate the exact T13 response, including all bindings, the fixed effect, original proposal ID, times and expiry. Confirm commitment by an independent exact retry before releasing the receipt. A proposal receipt proves submission only. It cannot prove that the action is still pending, decided or executed. Fail closed on rollback, conflicting or ambiguous replies, timeouts, cancellation and access loss.
- [ ] Test an actual transport boundary with synthetic responses, including separate confirmations, concurrent delivery, missing response and exact recovery, mismatched tenant, session or grant, wrong selection, privileged evidence denial, duplicate JSON members and conflicting receipts. Keep the service credential, claims and request details out of failures and logs. Document the trusted caller contract and recovery.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Split T13 transport and durable receipt verification out of T29 so graph recovery can be reviewed independently.

- in_progress — Implement the worker-only T13 proposal adapter, with exact independent confirmation and no decision or execution capability.

- in_progress — Usage limit interrupted the executor after opening PR #294 at f563a15. Hosted run 49726254944 failed lint. Resume on this branch, executor restart queued.

- in_progress — Replacement executor assigned to PR #294 at f563a15. Repair formatting, confirm the authenticated run RPC arguments and document what T13 checks versus the original session check by T77. Verify all hosted checks.

- in_review — PR #294 at c768afc. Hosted run 51513744821 passed. Independent review queued for the next slot. Round 1 covers authorized proposal submission, exact durable confirmation and session binding.

- in_review — PR #294 at c768afc. Independent review assigned for round 1. Verify exact authenticated run and proposal receipt confirmation.

- changes_requested — Round 1 on PR #294. Fix 1 queued. Accept unrelated fractional JWT metadata with strict duplicate rejection and exact integer expiry. Exercise T13’s actual privileged evidence error.

- changes_requested — Fix 1 assigned at c768afc. Use duplicate-aware JWT decoding that accepts unrelated fractional metadata, while requiring unambiguous claims and integer expiry. Preserve RPC validation. Test real PostgREST P0002 evidence denial and stop without confirmation or error leakage.

- in_review — PR #294 at 2310c5e. Hosted run 51520725785 passed. Independent review queued for the next slot. Round 2 verifies JWT metadata and T13 evidence denial.

- in_review — PR #294 at 2310c5e. Round 2 reviewer assigned to verify duplicate-aware JWT handling and actual evidence denial.

- in_review — APPROVE. Hosted run 51520725785 passed. Round 2 approved. Confirmed exact T13 receipt on independent connections. Fractional metadata is allowed, ambiguous identity and evidence denial stop submission. T77 verifies the original session.

- done — PR #294 squash-merged at 4d02754. Round 2 approved. Confirmed exact T13 receipt on independent connections. Fractional metadata is allowed, ambiguous identity and evidence denial stop submission. T77 verifies the original session.
