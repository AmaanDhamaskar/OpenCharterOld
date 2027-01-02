# M4-T281 Bind one private mail invocation to its committed dispatch

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T281-signing-mail-dispatch |
| Base | milestone/M4 |
| Depends on | T98, T105, T113, T119, T126, T147, T148, T153, T174, T175 |
| Requirements | SIG-2, SIG-4, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Use the private T119 composer on a live, authenticated, single-use dispatch from the original worker. Keep relay acceptance separate from local settlement.

## Scope

Only internal TypeScript and tests in apps/worker/src/signing/ and docs/signing-mail-dispatch.md. Use the existing isolated T126 loopback transport for qualification. No live delivery, deployed listener, public exports, SQL, external SMTP, durable mail, log or dependency changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Recheck the original live invocation, cancellation and full remaining budget at the point of taking custody after the final await. Include isolated cancellation and deadline tests during that gap and require zero private material transfers, connections or submissions. Retain cleanup and post-transfer checks.

- [ ] Implement the receiving side of the T98 private hop for an invitation or first code. Bind the exact original invocation, T147 or T174 committed dispatch and separate current issuance, custody, authority and qualified deployment observations from trusted adapters. Match the worker, audience, scoped recipient, credential, generation, fence, purpose and deadlines before accepting a single private handoff. Accept no caller authority flag or provider-supplied material.
- [ ] Use T119 once for the bound operation after all checks and immediately recheck at transport admission. Enforce one connection per message, conservative monotonic and database deadlines, cancellation and disposal across delayed work. Treat uncertainty as terminal for invocation. Preserve a late historical observation separately. Only a qualified exact T119 result may indicate relay acceptance. Return only bounded private evidence for subsequent independent T148 or T175 settlement. Never expose content or imply delivery, durable success or permission to retry.
- [ ] Use the existing isolated relay and synthetic data to exercise both message types, activation denial, replaced or reused custody, cancellation, expiry, crossed operations, changed configuration, late reply and ambiguous response. Verify invocation counts, closure and fixed failures. Document test-only observations, required live transport and broker checks and retention.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Join T119 and the isolated T126 transport at the committed invocation boundary.

- in_progress — Bind T119 and the isolated T126 relay to one authorized committed T147 or T174 invocation.

- in_review — PR #678 at c03112b. Hosted run 53229426868 passed. Independent review assigned. Review T119 and T126 invocation binding, deadlines, cancellation and historical evidence for both delivery purposes.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #678. Require independent material provenance, final time budget, terminal denials and preservation of uncertainty.

- changes_requested — Fix 1 assigned at c03112b. Test and fix all four findings. Specify T174 assigned flow and custody deadline mapping for T282.

- in_review — PR #678 at f7e196c. Hosted run 53235573769 passed. Independent review assigned. Round 2 checks material provenance, final budget, terminal admission errors and late evidence after confirmed uncertainty.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #678. Bind private confirmation to this dispatch. Enforce both transport deadlines at use and avoid fractional clock rounding.

- changes_requested — Fix 2 assigned at f7e196c. Fix the three blocking findings with crossed confirmation, transport expiry and fractional clock tests. Match T161 in the code fixture.

- in_review — PR #678 at c5a78cf. Hosted run 53241140323 passed. Independent review assigned. Round 3 covers exact settlement confirmation, shared transport cutoffs, fractional time and T161 fixture alignment. T282 uses isolated adapters. Live qualification remains separate.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #678. A cancellation or deadline after the last awaited check can still allow a transfer attempt.

- changes_requested — Rewrite assigned at c5a78cf on PR #678. Gate transfer immediately before taking private material and preserve all post-transfer controls. I checked execute and inspect in signing-mail-dispatch.ts. The final await separates the last time sample from takeMaterial, and the next check follows transfer. A terminal denial must prevent that transfer even when the adapter would subsequently refuse it. Require fresh independent approval before merge.

- in_review — PR #678 at 60017c1. Hosted run 53246668661 passed. Independent review assigned. Round 4 covers the last check before transfer and cancellation during transfer. Loopback only.

- in_review — APPROVE. Round 4 on PR #678. Round 4 approved. Private delivery checks the original dispatch and the remaining budget before transfer. Late acceptance follows confirmed uncertainty. Synthetic loopback only.

- done — PR #678 squash-merged at bc2ad03. Round 4 approved. Private delivery checks the original dispatch and the remaining budget before transfer. Late acceptance follows confirmed uncertainty. Synthetic loopback only.
