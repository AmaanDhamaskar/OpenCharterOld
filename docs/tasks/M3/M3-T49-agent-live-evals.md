# M3-T49 Bound opt-in provider evaluations and record costs

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T49-agent-live-evals |
| Base | milestone/M3 |
| Depends on | T22, T48 |
| Requirements | AG-7, AG-8, AG-9 |
| Security-sensitive | yes |

## Goal

Enable an explicit, cost-bounded provider evaluation using synthetic cases at milestone review only.

## Scope

packages/agent/evals live runner with ordinary offline tests of its guards, docs/agent-evals.md, minimal root command registration as needed and the evaluation command descriptions in AGENTS.md, README.md and docs/ARCHITECTURE.md. Never run a live evaluation for this task. No secrets in CI.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Reject live dispatch before handling credentials when Node TLS key logging is enabled, including command line and inherited NODE_OPTIONS. Cover equivalent option spellings and document the supported launch environment. Keep the guard independent of HTTP diagnostics.
- [ ] Prove denial with offline subprocess checks for both startup paths without sending traffic, creating secrets or recording key data. Keep the supported clean launch working under mocked transport and retain all earlier billing and privacy tests.
- [ ] Default to offline. Require explicit local opt-in, a configured model, synthetic fixtures only, existing guarded adapter and lower of requested and remaining USD 10 milestone allowance. Fail before calls if prior spend, usage bounds or pricing cannot be verified. Persist conservative reservation accounting across attempts, hold uncertain costs and stop when exhausted.
- [ ] Test no credentials and CI refusals, disabled default, malformed settings, duplicate attempts, missing usage, partial failure and aggregate budget exhaustion with mocks. Output sanitized case identifiers, pass status and cost only. Document safe invocation and audit evidence. Retain the mandatory T48 offline gate in CI. Keep pnpm test:evals offline by default, with live mode only by deliberate local opt-in at milestone review.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Keep the evaluation spend gate independent from product ceilings.

- todo — Reconcile command documentation with T48 and the explicit live mode. Use only offline tests for this task.

- in_progress — Implement opt-in provider evaluations, conservative spend accounting and command documentation. Mock all providers. No live spend.

- in_review — PR #362 at f62af57. Hosted run 51730921586 passed. Independent review assigned. Verify opt-in dispatch, local journal and cost cap with mock providers only.

- changes_requested — Round 1 on PR #362. Fix 1 queued. Require verified route and case billing bounds and reconciliation on unresolved journal recovery before further dispatch. No live evaluations.

- changes_requested — Fix 1 assigned at f62af57. Require locally verified billing bounds and fail closed until interrupted reservations are reconciled. Keep every test offline.

- in_review — PR #362 at ec61711. Hosted run 51739209859 passed. Independent review assigned. Recheck the billing bounds, settlement failures and recovery. No live spend.

- changes_requested — Round 2 on PR #362. Reject ambiguous billing evidence and refuse HTTP diagnostics before provider calls.

- changes_requested — Fix 2 assigned at ec61711. Reject duplicate fields and unsafe numeric inputs, check Node debug settings, add offline regressions and document the guard. No live evaluations.

- in_review — PR #362 at e89bf01. Hosted run 51744523734 passed. Independent review assigned. Recheck the evidence parser and HTTP diagnostics guard. All 21 offline evaluations passed.

- changes_requested — Round 3 on PR #362. TLS session logging remains possible independently of HTTP diagnostics.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I reviewed PR #362 at e89bf01. The preflight checks HTTP debug settings but does not cover TLS key logging. This prevents approval under AGENTS section 2.6. A fresh executor is assigned to isolate the remaining startup configuration issue while retaining all billing fixes.

- in_review — PR #362 at 4bca08e. Hosted run 51748467327 passed. Independent review assigned. Rewritten criteria passed offline TLS logging regressions and all 21 evaluations.

- in_review — APPROVE. Hosted run 51748467327 passed. Round 4 approved. Verified offline TLS and HTTP diagnostic refusals, bounded spend and interrupted reservation recovery. No live calls.

- done — PR #362 squash-merged at c97770f. Round 4 approved. Verified offline TLS and HTTP diagnostic refusals, bounded spend and interrupted reservation recovery. No live calls.
