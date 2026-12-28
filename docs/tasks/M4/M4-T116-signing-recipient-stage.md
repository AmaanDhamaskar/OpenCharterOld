# M4-T116 Derive current signing stages from exact committed confirmations

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T116-signing-recipient-stage |
| Base | milestone/M4 |
| Depends on | T02, T11, T16, T17, T77, T78, T79 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Make ordered and parallel progress reproducible from an immutable review and trusted committed signature facts.

## Scope

Pure internal helper and tests under packages/signing/src/ and docs/signing-stages.md. Use the existing review and assignment validators. No public exports, SQL, keys, network, UI, time source, event append or access decision.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Recheck the reviewed plan, grants and exact recipient assignments. Accept bounded, closed projections of committed individual signature receipts in their authoritative journal order. Bind each to the correct company, envelope, revision, review commitment, recipient and consent evidence. Reject duplicates, stale or crossed identities, malformed or contradictory histories and out-of-order serial completions. Document the independent locked receipt, journal and live authorization checks the service must supply.
- [ ] Compute the outstanding eligible individual signing stage from the explicit routing order, independent of recipient array order. Preserve parallel eligibility. Distinguish all required signatures from sealed candidate confirmation and from actual finalization. Keep secure send viewer-only and refuse signing facts for it. No claim that stage eligibility grants access, authorizes issuance or overrides revocation.
- [ ] Test both modes, empty and partial progress, reordered and duplicate facts, serial gaps, parallel races, multiple PDFs with per-document access, wrong review, receipt and signer scopes, viewer-only use, maximum recipients and immutable snapshots. Return only the minimum frozen stage facts or fixed failures.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use the same reviewed routing facts during dispatch and guest checks. Require independent live authorization.

- in_progress — Derive the current signing stage from reviewed routing and exact committed facts. Keep authorization separate.

- in_review — PR #531 at 5dab077. Hosted run 52314899863 passed. Independent review assigned. Verify journal order, exact consent references, reviewed assignment binding and the distinction between individual signatures and finalization.

- in_review — APPROVE. Hosted run 52314899863 passed. Round 1 approved. Compute stages against T79 and exact journal receipts. The service must verify the locked checkpoint and current authority.

- done — PR #531 squash-merged at 5df9825. Round 1 approved. Compute stages against T79 and exact journal receipts. The service must verify the locked checkpoint and current authority.
