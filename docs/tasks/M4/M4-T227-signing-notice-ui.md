# M4-T227 Show the committed access notice in the initiating guest document

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T227-signing-notice-ui |
| Base | milestone/M4 |
| Depends on | T120, T168, T189, T191, T192, T205, T222, T225 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Let each verified guest explicitly request the reviewed disclosure and see exactly what access means before opening a document.

## Scope

Extend packages/signing/src/guest-shell/, intercepted synthetic HTTPS tests in apps/web/e2e/ and docs/signing-guest-shell.md. Follow docs/DESIGN.md. No service changes, persistent storage, production traffic, document release, consent, field capture or signature.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Offer an explicit action after successful verification for either purpose. A fresh trusted activation alone sends the exact T192 open-notice request with this flow's verified tab and command proofs. Use the existing T120 transport, strict T191 deadlines and teardown. Prevent repeat, overlapping commands, held-key activation, passive access and reuse after navigation.
- [ ] Accept only the bounded T225 response to the original active exchange. Check T229 proof shape against permissions, retain the bundle only in the initiating document closure and clear it with the verified state. Display no proof or selectors. Present T222 disclosures, permissions, ordered document labels and exact expiry clearly on mobile and with a keyboard. Explain evidence, retention and sealed handling where applicable. Preserve viewer restrictions. Use safe text, focus and announced states. Keep T205 exit available after display. Give generic help on failure and clear the private display and pending work on teardown.
- [ ] Exercise both signing modes and secure send with genuine synthetic displays. Test malformed, late, crossed and failed results, expiry, logout, touch, keyboard, visibility loss and history restoration. Keep production no-store and intercepted history controls. Verify no private state leaks to URLs, storage, history, logs or captures. Document the outstanding document and consent gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Offer the T225 notice on explicit request and retain the existing exit and teardown behavior.

- todo — Keep the fresh T229 bundle private to the initiating guest document.

- in_progress — Use T225 private notice and T229 command proofs in the initiating document. Preserve explicit activation, logout and private teardown.

- in_review — PR #639 at c698d00. Hosted run 52878410642 passed. Independent review assigned. Check the verified notice, browser command isolation, deadline, teardown, keyboard, touch and guest exit.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #639. Wall-clock rollback during the open request can extend notice and proof custody.

- changes_requested — Fix 1 assigned at c698d00. Anchor review expiry before dispatch and exercise a delayed valid response crossing the cutoff under wall-clock rollback.

- in_review — PR #639 at 819eed6. Hosted run 52884348678 passed. Independent review assigned. Verify notice and proof expiry against both clocks while the request is still pending.

- in_review — APPROVE. Round 2 on PR #639. Round 2 approved. A late notice during clock rollback leaves the display and proof bundle empty. Production keeps private no-store.

- done — PR #639 squash-merged at 6555a9f. Round 2 approved. A late notice during clock rollback leaves the display and proof bundle empty. Production keeps private no-store.
