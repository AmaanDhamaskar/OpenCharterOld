# M4-T258 Check a pinned active certificate for a single standard finalization

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T258-signing-seal-selection |
| Base | milestone/M4 |
| Depends on | T64, T104, T105, T106, T108, T140, T151, T251 |
| Requirements | SIG-1, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Check an independently authenticated approved certificate selection and supervisor admission against the exact manifest before each private issuer or publication step.

## Scope

Private TypeScript and tests under packages/signing/src/activation/ and docs/signing-certificate-changes.md. Follow docs/signing-activation.md. No key access, issuer, production control plane, activation, permission changes, new dependencies or public exports.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind the independently confirmed primary selection, permanent deployment key binding and independent reconciled checkpoint to the same scoped company, purpose, generation, qualified version, pin and authenticated history. Require an eligible active selection and matching T251 manifest. Reuse T105 and the T151 proposal and recorded transition contracts. Reject proposals alone, unresolved or superseded transitions, revocation, uncertain clocks and unconfirmed custody.
- [ ] Require the qualified supervisor's original scoped live admission across the checked operation, including cancellation or emergency closure and the distinct commit permit. Check the exact attempt, purpose, slot if applicable, generation, epoch, deployment and bounded lifetime. Consume admission only for the intended phase. Fail closed before a private operation on a missing or stale check. Specify the actual primary and supervisor checks the deployment has to supply.
- [ ] Test synthetic T151 setup and replacement, wrong tenant and purpose, crossed manifest, generation, scope or leaf, stale preflight, expired time bounds, closure before dispatch or after permit and unresolved settlement. Keep tests and diagnostics free of sensitive material. Document simulated trust and the production release gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use the independently reconciled active selection, with no production certificate access.

- in_progress — Check active owner-approved selection and supervisor authority for the exact T251 standard set and phase.

- in_review — PR #652 at 79fb4fd. Hosted run 52958060358 passed. Independent review assigned. Checks the pinned certificate and exact admission, including the publication transaction permit.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #652. The tests missed a fresh handoff after uncertain settlement and closure after permit issuance.

- changes_requested — Fix 1 assigned at 79fb4fd. Prove settlement gates a distinct handoff and that closure after permit issuance prevents commit dispatch.

- in_review — PR #652 at e2cec6b. Hosted run 52964981653 passed. Independent review assigned. Exercises publication handoff on separate admission and closure after permit issuance.

- in_review — APPROVE. Round 2 on PR #652. Round 2 approved. Certificate selection and admission checked per phase, including closure after permit and handoff after settlement.

- done — PR #652 squash-merged at 2323c77. Round 2 approved. Certificate selection and admission checked per phase, including closure after permit and handoff after settlement.
