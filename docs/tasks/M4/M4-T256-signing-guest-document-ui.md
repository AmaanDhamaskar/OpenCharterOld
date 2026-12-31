# M4-T256 View an assigned document or request a permitted download from the guest screen

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T256-signing-guest-document-ui |
| Base | milestone/M4 |
| Depends on | T191, T205, T227, T230, T242, T243 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Connect the standard signer and viewer screens to the checked T242 representation through the original guest document.

## Scope

Private guest shell and tests in packages/signing/src/guest-shell/, synthetic intercepted HTTPS in apps/web/e2e/ and docs/signing-guest-shell.md. Respect docs/DESIGN.md and T92. No production traffic or deployment, signature effects, new dependencies, sealed plaintext or public routes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] After the required notice, show only permitted standard document actions in recipient order. Require a deliberate action, single outstanding request and exact T230 ordinal, command, original tab and proof. Validate the complete T242 response and deadlines before presenting the allowed output. Keep preview-only grants limited to checked rendered pages, with no PDF bytes or download affordance. Preserve consent, logout and viewer restrictions. Leave unqualified sealed operations unavailable.
- [ ] Support mobile, keyboard, reduced motion and accessible status and navigation for multiple pages. Keep sensitive data out of URLs, caches, storage and captures. Clear owned views and temporary resources on interruption, expiry, visibility loss, replacement, history restoration or logout. Never retry or reuse an uncertain transfer automatically.
- [ ] Use synthetic T242-compatible bodies and intercepted browser tests for signer and viewer flows, blank or multi-page documents, strict response handling, malformed or crossed representations, timing, abort and revocation. Preserve private no-store in deployment. Document remaining integration checks.
- [ ] Separate reversible preparation of a pending save from the final handoff. Recheck the original live view and all exclusive deadlines immediately before dispatch after copying bytes and preparing the link. On denial clear temporary state and revoke the object URL without a download or a success message. Exercise expiry during preparation as well as successful save and document device suspend and resume qualification.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Connect disclosed document actions to checked standard previews and permitted downloads.

- in_progress — Present only checked standard pages or permitted downloads on request, with mobile, keyboard and teardown coverage.

- in_review — PR #654 at 6ea0044. Hosted run 52970969805 passed. Independent review assigned. Exercises checked raster previews and permitted PDF saves from the original guest screen.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #654. A clock rollback before dispatch could extend access. Revocation during transfer needs direct coverage.

- changes_requested — Fix 1 assigned at 6ea0044. Anchor deadlines to the original document and test clock rollback before dispatch and worker revocation during a read.

- in_review — PR #654 at 6a4373d. Hosted run 52979010432 passed. Independent review assigned. Checks pre-dispatch rollback and revocation after partial delivery for both commands.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #654. Initial browser clock skew can extend the release past its deadline despite the rollback fix.

- changes_requested — Fix 2 assigned at 6a4373d. Anchor to trusted issuance and monotonic navigation time including transit, test a slow initial clock and list all four assets.

- in_review — PR #654 at da8a4ba. Hosted run 52986282688 passed. Independent review assigned. The initial slow-clock regression includes two seconds of navigation time and checks the original worker deadline.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #654. The final download can cross the deadline while the browser prepares the file.

- changes_requested — Rewrite assigned at da8a4ba on PR #654. Separate preparation from final authorization and exercise expiry during the PDF copy. I confirmed that the current check precedes synchronous Blob and URL creation and that the timer cannot interrupt that work. A final authorization check is needed at the browser handoff even after both clock corrections. Require fresh independent approval before merge.

- in_review — PR #654 at 357edb7. Hosted run 52993647789 passed. Independent review assigned. Checks the final save after Blob creation and revocation without download when the copy crosses expiry.

- in_review — APPROVE. Round 4 on PR #654. Round 4 approved. Checked guest previews, permitted downloads, original deadline at save and revocation passed. Qualify device suspend before deployment.

- done — PR #654 squash-merged at 77c5501. Round 4 approved. Checked guest previews, permitted downloads, original deadline at save and revocation passed. Qualify device suspend before deployment.
