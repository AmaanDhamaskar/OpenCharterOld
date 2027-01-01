# M4-T268 Let the standard signer review and enter only their assigned fields

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T268-signing-guest-field-editor |
| Base | milestone/M4 |
| Depends on | T17, T92, T239, T243, T248, T256, T267 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4 |
| Security-sensitive | yes |

## Goal

Offer a private, accessible field editor in the initiating guest document after the signer has explicitly consented.

## Scope

Private guest shell, directly related tests in packages/signing/src/guest-shell/ and apps/web/e2e/, and docs/signing-guest-shell.md. Use T267 and T248. No new route, external assets, SQL, document approval, preview submission, signature effects, sealed plaintext or deployment.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Preserve the consent-only reply. Require a deliberate action for field-plan access, strictly validate T267 replies, exact T248 order, assigned document positions, supported field kinds, rectangles and bounded inputs. Consume the command once. Give viewers and sealed recipients no field editor. Preserve exit, authorized document access and one outstanding command.
- [ ] Provide keyboard and mobile inputs for signature, initials, text, calendar date and checkbox in assigned order with document and page labels, accessible errors and clear explanation of the later preview and separate confirmation. Preserve exact entries with T17 constraints and bounded encoded sizes. Keep the submission proof and fields transient in the original document. Never submit, confirm or sign from field input.
- [ ] Preserve strict CSP, no-store, T256 deadline handling and teardown. Clear entries, proof and pending requests on loss of the originating view, expiry, visibility loss, navigation, history restore and logout. Prevent autofill and browser persistence where supported. No private material in diagnostics, URLs, captures or persistent storage.
- [ ] Exercise all field kinds, recipient ordering, unsupported and crossed replies, interrupted reads, expiry, separate tabs, keyboard, touch and reduced motion through intercepted synthetic HTTPS. Document browser limits and the remaining checked preview and confirmation steps.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Offer an assigned field editor only after confirmed plan rotation. Keep signature confirmation separate.

- in_progress — Implement the mobile and keyboard field editor after T267 proof rotation. Keep each entry in the initiating document only.

- in_review — PR #660 at d70e6be. Hosted run 53127811476 passed. Independent review assigned. Verify one-use plan access, assigned field validation, mobile controls and cleanup on exit.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #660. The documented guest shell package omits the new field editor asset.

- changes_requested — Fix 1 assigned at d70e6be. Document the complete asset list and distinguish repeated fields with accessible labels and a regression test.

- in_review — PR #660 at 35fd759. Hosted run 53133605377 passed. Independent review assigned. Check complete shell packaging and repeated field labels in keyboard order.

- in_review — APPROVE. Round 2 on PR #660. Round 2 approved. Accessible assigned field positions, keyboard and touch input, one-use opening and cleanup passed. The guest package lists all assets. Checked previews and signing remain separate.

- done — PR #660 squash-merged at f3f3fcb. Round 2 approved. Accessible assigned field positions, keyboard and touch input, one-use opening and cleanup passed. The guest package lists all assets. Checked previews and signing remain separate.
