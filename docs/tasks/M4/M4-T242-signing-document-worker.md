# M4-T242 Release one checked guest document on the original authorized request

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T242-signing-document-worker |
| Base | milestone/M4 |
| Depends on | T113, T189, T208, T225, T229, T230, T231, T233, T235, T240, T241 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Carry an admitted preview or download through the two confirmed database exchanges with cancellation and private custody.

## Scope

Private TypeScript and fixtures under packages/signing/src/guest-browser/ and packages/signing/src/guest-verification/ and docs/signing-document-worker.md. Use T240 and T241 contracts and a narrow private qualified artifact adapter. No public exports, activation, actual renderer, migration or changes to guest pages.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Consume the genuine T230 request once. Match the independently authenticated disclosure, live locked authority, exact proof, stage, T79 review, grants, artifact and journal to T233 and T240. Confirm the original T113 preparation before invoking the adapter. Verify its exact bounded scope and result against the preparation. Require independent fresh validation through T241 on the original request before any handoff. Do not hold locks over processing.
- [ ] Release only on verified original commit and fresh matching audit. Limit custody to one response, fixed private headers, strict output kind, length, digest and bounded stream with backpressure, deadlines, cancellation and revocation. No output on uncertain or stale confirmation. Prevent replay, late completion and reuse of disposed work. No session or proof echoes, headers from input, private diagnostics, storage URLs, range or automatic retry.
- [ ] Test genuine synthetic signer and viewer commands, narrower grants, both modes, committed evidence substitutions, expiry, cancellation during waits and transfer, stale proof or authority, wrong command, output and journal, lost commit and response. Document the remaining production artifact, transport and browser gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Authorize and stream only the exact assigned output for this committed exchange.

- in_progress — Implement the one-use guest document worker on both committed exchanges. Keep private worker modules and fixtures separate from T255.

- in_review — PR #648 at 0771978. Hosted run 52928472217 passed. Independent review assigned. Original request, both commits and audited private transfer. T252, T256 and T257 remain separate.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #648. Align envelope key version bounds and exercise a committed wrong command.

- changes_requested — Fix 1 assigned at 0771978. Check valid large key versions and reject a different journal command even after confirmed commit and audit.

- in_review — PR #648 at 5f169c0. Hosted run 52934422407 passed. Independent review assigned. Round 2 covers safe-integer key versions and mismatched committed commands.

- in_review — APPROVE. Round 2 on PR #648. Round 2 approved. Original request and both commits required. Confirmed large key versions and wrong-command denial.

- done — PR #648 squash-merged at ef42ad0. Round 2 approved. Original request and both commits required. Confirmed large key versions and wrong-command denial.
