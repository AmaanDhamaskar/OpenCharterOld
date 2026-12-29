# M4-T181 Recover a lost code-entry reply in the initiating document

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T181-signing-guest-continuation-ui |
| Base | milestone/M4 |
| Depends on | T120, T154, T155, T166, T167, T168, T176 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Preserve the explicit request flow across a lost redemption response. Install only the current tab’s exact code-entry proof set for the next operation.

## Scope

Extend packages/signing/src/guest-shell/, corresponding intercepted HTTPS tests in apps/web/e2e/ and guest shell documentation. No production endpoints, SQL, service activation, code verification, resend or credential storage.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the shipped T168 shell and exact T176 reply. Keep the original tab proof and source continuation in memory until the current bundle is installed or the flow ends. Clear the invitation at dispatch. Never submit redemption again with the same action. A lost reply can offer an explicit, accessible Continue action without a delivery claim. Never infer success from transport or issue requests passively.
- [ ] Use only T166 continue with the original flow, tab and source proof, null redemption source challenge and an increasing nonwrapping sequence starting at one. Preserve source authority only for that pending operation. Discard stale, delayed, out-of-order, crossed or invalid replies. Check exact T155 projection, response bounds, type and family context. A local timeout or disconnect cannot authorize verification. Bound pending state, attempts and lifetime. Clear all proof references and cancel jobs on exit, visibility loss or history restore.
- [ ] Exercise keyboard and compact touch flows for both families. Lose the original and first continuation response, prove the next accepted bundle matches the correct tab and no extra start or redeem occurs. Check stale and late responses, multiple tabs, deadline, teardown, storage and capture protections with synthetic traffic. Document the later code input and server qualification gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep lost-reply recovery explicit and limited to the original tab and source proof.

- in_progress — Recover lost T176 responses only through explicit continuation in the originating T168 document.

- in_review — PR #571 at 842b4f5. Hosted run 52501166747 passed. Independent review assigned. Review tab isolation, late responses, explicit continuation and teardown. CMS 52501166668 passed.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #571. Require fresh activation and monotonic expiry. Prove winning bundle retention and correct the marker check.

- changes_requested — Fix 1 assigned at 842b4f5. Address all four findings in the shell and synthetic fixture without a production proof inspection hook.

- in_review — PR #571 at 0121e41. Hosted run 52507863098 passed. Independent review assigned. Round 2 checks held Enter, expiry and retained tab proofs. CMS 52507864586 passed.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #571. Require a new pointer press and prove continuation-specific teardown.

- changes_requested — Fix 2 assigned at 0121e41. Bind each offer to fresh activation across input modes and check its own cancellation on navigation.

- in_review — PR #571 at 38d3032. Hosted run 52514728464 passed. Independent review assigned. Round 3 checks fresh activation for each offer and navigation aborts. CMS 52514728483 passed.

- in_review — APPROVE. Round 3 on PR #571. Round 3 approved. Explicit fresh activation, original tab binding, monotonic expiry and navigation teardown verified.

- done — PR #571 squash-merged at 7224eeb. Round 3 approved. Explicit fresh activation, original tab binding, monotonic expiry and navigation teardown verified.
