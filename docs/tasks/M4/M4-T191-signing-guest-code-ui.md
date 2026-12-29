# M4-T191 Verify an emailed code from the initiating guest document

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T191-signing-guest-code-ui |
| Base | milestone/M4 |
| Depends on | T120, T166, T168, T176, T181, T189, T190 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Let a signer or viewer submit an eight-digit code explicitly from a phone or keyboard. Keep the verified step private to the initiating document.

## Scope

Extend packages/signing/src/guest-shell/, corresponding intercepted HTTPS tests in apps/web/e2e/ and docs/signing-guest-shell.md. Follow docs/DESIGN.md and T120. No new server routes, protected access, production connections, resend, logout or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] After exact T181 acceptance, offer one labeled, announced, mobile-friendly code field with numeric keyboard, paste and transient one-time-code assistance. Preserve leading zeroes. Require exactly eight ASCII digits. Never turn longer input into a valid submission by truncation. A fresh trusted submit alone sends the T166 verify command with the exact current flow, challenge, tab and command proofs. No automatic submission, repeat, pending overlap or continuation of verification. Clear the field on dispatch and teardown.
- [ ] Preserve T181 deadlines for initial redemption and recovery. Bound code entry separately by a conservative monotonic lifetime starting with the original request, no longer than the T120 code and binding windows. No extension on denial, wall clock rollback or return to the page. Bound each request and reject late or crossed replies. Accept only the exact current T190 response. On eligible denial replace the entire code-entry bundle and require a new explicit action. On success discard every pending proof, retain only the fresh T189 tab state in memory and stop before any access notice or release. Never read or store a bearer. On loss or uncertainty clear the flow and offer generic help requesting a new link.
- [ ] Test both families, immediate and continuation paths, paste and leading zeroes, invalid input, touch and keyboard including held keys, interrupted and delayed replies, denied retry with fresh proofs, expiry, navigation, history and teardown. Confirm no passive requests, no cookie or private values in visible messages, storage, URLs, logs or test captures. Preserve the existing shell security headers and interception controls. Document the subsequent open-notice gate.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Connect the accepted T181 challenge to T190 before enabling the notice.

- in_progress — Connect explicit mobile and keyboard code submission to T190 with bounded, memory-only proofs.

- in_review — PR #583 at 67b4b42. Hosted run 52576228406 passed. Independent review assigned. Check explicit verification, tab custody and five-minute local expiry.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #583. History restoration can disclose whether verification succeeded.

- changes_requested — Fix 1 assigned at 67b4b42. Restore the neutral landing and test Chromium persisted history after both code entry and verification.

- in_review — PR #583 at 77de8da. Hosted run 52585241633 passed. Independent review assigned. Round 2 checks neutral restoration. Only the two synthetic post-request history fixtures adjust caching to exercise persisted pageshow.

- in_review — APPROVE. Round 2 on PR #583. Round 2 approved. Explicit code verification and neutral history restoration. Two synthetic Chromium history cases use no-cache. Production retains no-store.

- done — PR #583 squash-merged at 556439b. Round 2 approved. Explicit code verification and neutral history restoration. Two synthetic Chromium history cases use no-cache. Production retains no-store.
