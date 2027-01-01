# M4-T274 Resolve a confirmed posted grant packet to its original issuance and evidence

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T274-signing-posted-grant-source |
| Base | milestone/M4 |
| Depends on | T89, T236, T237 |
| Requirements | SIG-8, EQ-5, EQ-7 |
| Security-sensitive | yes |

## Goal

Resolve the posted profile of ADR 0060 for T237 using a current bound admin read, the confirmed M2 packet and the original grant row.

## Scope

Private server-only modules and tests under apps/web/lib/equity/ and docs/signing-grants-handoff.md. Keep existing UI, return status and public APIs unchanged. No database change, new grants, live calls, send, posting or ledger changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Reassemble and authenticate the original M2 packet using the existing typed digest at the frozen cutoff. Require the precise current admin selection and verified non-anonymous user, matching company, current ledger revision, exact original issuer, stakeholder and posting, native OCF transaction and security IDs and distinct row identities. Reject successor, future, foreign or pending grants.
- [ ] Bind the exact original instrument and independent consent versions to current authorized source observations. Supply a private T237 compatible posted origin. Require agreement between packet contact data and independent party observations under the ADR. Do not grant authority from packet content. Preserve the separate T236 and live appointment checks. Preserve original ledger evidence and signing_unavailable until the complete authorized workflow is available.
- [ ] Test direct restricted stock and option issuance, exact digest and cutoff, swapped posted row or OCF IDs, changed authority, contact or evidence, replay with stale revision and absence of signing or posting effects. Use only synthetic data. Document assumptions and remaining integration.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prepare the posted evidence path separately from a new pending Equity proposal.

- in_progress — Check the confirmed packet at its original cutoff against a current authorized administrator read and exact posting and evidence.

- in_review — PR #664 at 5993839. Hosted run 53146274047 passed. Independent review assigned. Check frozen packet digest, posted origin, current administrator and independently resolved contacts and evidence.

- in_review — APPROVE. Round 1 on PR #664. Round 1 approved. Current admin, original posting, packet and independent contacts checked. The durable service handoff remains separate.

- done — PR #664 squash-merged at 66d939d. Round 1 approved. Current admin, original posting, packet and independent contacts checked. The durable service handoff remains separate.
