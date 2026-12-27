# M4-T58 Embed an issued token in the exact authorized PDF candidate

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T58-pdf-embed-token |
| Base | milestone/M4 |
| Depends on | T19, T40, T54 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Insert the one authenticated issuer result without rewriting the PDF or changing any covered byte.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Only in-place token replacement on a private copy, synthetic tests and docs/signing-embed.md. Use the actual candidate produced by T54 and T19 reservation helpers. No issuance, key access, CMS validation logic, export claim or assembly authorization.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Check the exact blank candidate from a private immutable snapshot against its independently supplied expected covered hash, profile and frozen file identity. Require the exact issuer token digest and independently validated DER. Apply lowest limits before copying. Change only the validated reservation span in a new owned buffer. Never search for a marker in opaque stream content.
- [ ] Reopen the completed snapshot with T40. Compare coverage and token digest, exact slot length, and all untouched bytes. Return the whole-file measurement separately. Keep receipt authority, CMS verification and download binding independent. Reject a previously filled candidate and never expose partial output.
- [ ] Use T54 output and controlled synthetic tokens, both modes, malformed or oversized inputs, wrong or substituted candidate and token, repeated embedding, detached or mutable byte views, changed covered content and unchanged original bytes. Document integration and remaining independent verification gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Embed the receipt-bound token only after the frozen candidate passes T40.

- in_progress — Embed the authenticated issuer token on a private copy of the T54 snapshot. Compare all independent coverage evidence and unchanged bytes.

- in_review — PR #451 at be6b59f. Hosted run 52062397494 passed. Independent review assigned. Verify ownership, limits, exact receipt-bound token insertion and byte-for-byte preservation of both covered ranges.

- in_review — APPROVE. Hosted run 52062397494 passed. Round 1 approved. The embedder checks the frozen candidate and token, then reopens the output and compares every covered byte.

- done — PR #451 squash-merged at d81d146. Round 1 approved. The embedder checks the frozen candidate and token, then reopens the output and compares every covered byte.
