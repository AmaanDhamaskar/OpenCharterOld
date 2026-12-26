# M3-T91 Bind deliberate closure selections to an encrypted graph pause

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T91-closure-invocation |
| Base | milestone/M3 |
| Depends on | T29, T78, T80, T82 |
| Requirements | AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Run the interactive part of T29 under T78 with a verified user selection and prove a durable pause before the route reports it.

## Scope

Private apps/worker/src/agent/closure, tests and docs/worker-closure.md. No HTTP registration, job consumption, package API changes or effect execution.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Connect T80 to the actual T29 graph and T27 invoker. Require the initiating live session, active grant, exact registered run and authorized displayed state. Check T39 command binding on restart. Use the same prepared request after a lost response. Hold the invocation until durable pause and release are verified. Never infer that the proposal is still pending from its submission receipt.
- [ ] Test the compiled graph and encrypted journal with synthetic configuration, denial and restart. Include a lost proposal response, duplicate requests, substitution of the selection, run or initiating session, revocation, cancellation and inability to confirm a durable checkpoint. No model, effect, extra permission, credential persistence or client-controlled recovery path.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Split the interactive worker from the T29 graph. Keep T88 limited to reads and drafts.

- in_progress — Executor assigned the initial T29 interactive proposal and encrypted pause under original authority. Confirm release before returning the summary.

- in_review — PR #329 at f122508. Hosted run 51625115722 passed. Independent review assigned. Check registration and selection, lost proposal replies, encrypted pauses and confirmed invocation release.

- changes_requested — Round 1 on PR #329. Three tests stop before their intended checks for changed selections, substituted sessions and unconfirmed interrupts.

- changes_requested — Fix 1 assigned at f122508. Use live second selection and session fixtures. Fail interrupt persistence after proposal and verify safe recovery of the original action.

- in_review — PR #329 at 52bf5bb. Hosted run 51629404998 passed. Independent review assigned. Round 2 verifies revised fixtures reach saved selection comparison, T78 second session denial and interrupt failure after submission.

- in_review — APPROVE. Hosted run 51629404998 passed. Round 2 approved. Exact closure selection, session ownership and encrypted pause recovery verified without a second proposal.

- done — PR #329 squash-merged at f9f39fd. Round 2 approved. Exact closure selection, session ownership and encrypted pause recovery verified without a second proposal.
