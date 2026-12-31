# M4-T248 Bind the next draft and confirmation requests to the signer and committed consent

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T248-signing-draft-proofs |
| Base | milestone/M4 |
| Depends on | T13, T17, T120, T189, T229, T231, T234, T235, T238, T239 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7 |
| Security-sensitive | yes |

## Goal

Give a verified standard signer a separate request proof for entering their own fields and a different proof for confirming a specific checked draft.

## Scope

Private modules and tests under packages/signing/src/guest-proofs/ and packages/signing/src/guest-browser/ plus docs/signing-draft-requests.md. Reuse T120, T189 and T229. Keep T235 acknowledgement and guest shell unchanged for now. No SQL, persistence, public exports, new dependencies or signature effects.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Specify closed, bounded same-origin POST shapes for requesting the assigned field plan, submitting a draft for checked preview and affirmatively confirming that draft. Use T120 and T230 transport and custody and the 64 KiB metadata ceiling. Use assigned field order or opaque local positions without exposing authority identifiers. Separate deliberate submission and confirmation from consent, field input and page display. Enforce canonical requests, per-field bounds and signer-only admission.
- [ ] Bind distinct command proofs to the live session, original tab, approved standard review, assignment, T234 consent receipt, disclosure and deadlines. Independent worker inputs must establish current T231 pending consent and eligibility. Confirmation must also bind the specific checked draft version and authorized page set. Never transfer an earlier proof after edit or replacement, even when values match. Keep only scoped verifiers in persistence. Use existing keys with distinct domains. Release transient proofs only to the initiating live exchange after confirmed commit. Document the exact private storage, browser and worker checks still needed.
- [ ] Test genuine fixture flows and both routing modes, another parallel consent, crossed proofs and roles, viewer and sealed denial, stale or missing consent, changed slots or drafts, invalid values and encodings, expiry, cancellation and one-use custody. Preserve existing notice and logout behavior.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate the assigned plan, draft preview and final affirmative command.

- in_progress — Bind plan, draft and confirmation proofs separately to the live signer, current consent, checked pages and exact draft. Keep T235 acknowledgement unchanged.

- in_review — PR #642 at b40df5e. Hosted run 52898829784 passed. Independent review assigned. Review separate proof binding, exact T234 and T231 timestamps and scope, submitted draft and page version, original commit and expiry.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #642. Require single-use T235 provenance, T233 role and transaction checks and confirmation using real checked T238 observations.

- changes_requested — Fix 1 assigned at b40df5e. Integrate a private one-use handoff into the T235 worker as needed, preserving its response and isolation. Include T238 fixture tests for edits and the earliest release deadline.

- in_review — PR #642 at d21ab96. Hosted run 52906345543 passed. Independent review assigned. Confirm single-use T235 exchange custody, exact T233 transactions and real T238 preview retirement in both routing modes.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #642. Follow-on issuance can accept a mismatched request ID or a later response deadline.

- changes_requested — Fix 2 assigned at d21ab96. Bind each admitted command to a fresh worker-owned request ID and absolute deadline through original commit and one-use release. Exercise both follow-on commands.

- in_review — PR #642 at fb61302. Hosted run 52912119616 passed. Independent review assigned. Verify both follow-on issuance and commit frames match the originating request and expiry, including prior T235 and T238 checks.

- in_review — APPROVE. Round 3 on PR #642. Round 3 approved. Verified T235 one-use handoff and both worker-owned follow-on exchanges through release, page changes, edits and expiry. T255 owns persistence.

- done — PR #642 squash-merged at a57da54. Round 3 approved. Verified T235 one-use handoff and both worker-owned follow-on exchanges through release, page changes, edits and expiry. T255 owns persistence.
