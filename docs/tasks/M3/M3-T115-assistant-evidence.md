# M3-T115 Verify selected resources and final evidence on the web server

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T115-assistant-evidence |
| Base | milestone/M3 |
| Depends on | T39, T79, T82, T88, T91, T114 |
| Requirements | AG-1, AG-2, AG-5, AG-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Independently confirm the exact authorized selection before T82 and the evidence returned through T79 before any sensitive output reaches the browser.

## Scope

Server-only apps/web/lib/agent/evidence, existing authorized web readers as needed, tests and docs/assistant-evidence.md. No new route, service credentials, direct worker imports or UI.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require T64 commit-only deployment verification for the actual configured gateway and checked transaction responses on all audited current-only reads before any key unwrap. Never fall back to general review on failure. Keep existing human historical review independent.
- [ ] Exercise production worker wiring for successful, unconfigured, mismatched and rollback-marked gateway responses. Prove no key unwrap on denied current-only requests. Document the deployment requirement.
- [ ] Under the current company, verified user and exact workspace grant, bind T39 commands and any separate Compliance selection to authorized records and explicit intent. Reject unverifiable references. For final rechecks implement the T79 server authority contract using existing authorized sources. Validate the exact selected ledger revision, cutoff and cited rows, Vault version, page and spans, current obligations, proposal receipt via T114 and other returned evidence as applicable. Include partial and draft variants. Let T41 call T82 after these checks.
- [ ] Exercise valid results and forged bindings, fake citations, substituted selections, inaccessible material, expired or decided proposals, stale grants, changed sources, cancellation, bounded timeouts and malformed responses. Never use result text as an authority, open links supplied by the model or return private records to the browser. Document any required trusted server inputs.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate server resource verification from T41 transport. Follow docs/assistant-browser-stream.md and reuse the authenticated readers for each domain.

- in_progress — Use current authorized readers to verify deliberate selections and final T79 evidence including T114 receipts before release. T41 wires transport and the last T82 check.

- in_review — PR #338 at e4ee06e. Hosted run 51656321331 passed. Independent review assigned. Verify exact selection, live access and browser evidence including citations, drafts and T114 receipts.

- changes_requested — Round 1 on PR #338. T82 can register under a changed grant. Check Vault eligibility before plaintext access and verify every applicable decision. Exercise dated ledger replay.

- changes_requested — Fix 1 assigned at e4ee06e. Include the T82 pre-create grant check in the web reader scope. Verify the exact original session and grant, current Vault versions and complete T24 decisions. Test nonzero dated Lumen balances and reporting basis.

- in_review — PR #338 at 7b27fda. Hosted run 51660545830 passed. Independent review assigned. Round 2 verifies the T82 session and grant before registration, current Vault eligibility and corrections, and dated Lumen evidence.

- changes_requested — Round 2 on PR #338. Require a current head immediately before worker decryption. Reject decision changes across pages.

- changes_requested — Fix 2 assigned at 7b27fda. Include the existing private Vault review handler in apps/worker/src/documents/term-review.ts and tests in scope. Use a restrictive current-only mode for this read, denied on older workers. Recheck after audited waits before decryption. Preserve normal historical human review. Compare complete per-version decisions and proposals across pages.

- in_review — PR #338 at 0f42465. Hosted run 51664079378 passed. Independent review assigned. Round 3 checks current-only review before decryption and consistent full review state across cited pages.

- changes_requested — Round 3 on PR #338. Current-only reads use the general Vault client without T64 gateway verification.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I verified the complete PR #338 diff through 0f42465 and the default RPC wiring in worker-vault.ts. General Vault reads can accept rolled-back audits. Reassign the current-only reader including apps/worker/src/worker-vault.ts, documents/term-review.ts and focused reuse of T64. Preserve earlier fixes.

- in_review — PR #338 at c6f6dfc. Hosted run 51667898474 passed. Independent review assigned. Round 4 checks production commit-only gateway verification and rollback denial before key unwrap for each audited read.

- in_review — APPROVE. Hosted run 51667898474 passed. Round 4 approved. Verified exact grant and session, 9,175,000 dated Lumen shares, T114 proposals, current audited Vault reads and cross-page decisions. T41 must recheck T82 after evidence verification.

- done — PR #338 squash-merged at 85cfb48. Round 4 approved. Verified exact grant and session, 9,175,000 dated Lumen shares, T114 proposals, current audited Vault reads and cross-page decisions. T41 must recheck T82 after evidence verification.
