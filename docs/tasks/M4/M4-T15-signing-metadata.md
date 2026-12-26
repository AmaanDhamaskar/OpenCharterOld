# M4-T15 Encrypt private delivery and signing evidence separately

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T15-signing-metadata |
| Base | milestone/M4 |
| Depends on | T01, T05 |
| Requirements | SIG-2, SIG-4, SIG-5, SIG-7, SIG-9, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give both modes a narrow worker-only way to protect delivery contacts and private signing evidence. Keep identity evidence separate from sealed material shared with signers.

## Scope

Internal packages/signing/src/signing-metadata.ts and directly related modules, tests and ADR 0035. Use shared payload encryption under the company key in a distinct domain. Only routing and evidence that the deployment must know may enter this boundary. No server-decryptable sealed content, generic arbitrary bytes, package exports, storage, network, analytics or UI.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Define strictly validated, bounded projections for the intended contact and server-observed signing evidence, with address provenance and explicit unavailable handling. Bind each authenticated ciphertext to exact company, envelope, immutable review GUID, mode, assignment and resource purpose. Keep personal contact and IP data out of public fields. Do not admit arbitrary documents, field values, passphrases, guest credentials or viewer analytics into these schemas.
- [ ] Reject missing or substituted identity, mode, purpose, company, assignment, evidence resource or revision. Reject unknown fields, malformed representations, tampering, over-limit data and interchange with other encrypted formats. Use safe failures. Test both modes, including failure with a synthetic shared sealed key. Test cleanup of owned private byte buffers.
- [ ] Document which private evidence the deployment can read and what remains exclusively browser-held. Keep signed-action IP provenance and guest analytics separate. Specify who must independently authenticate the inputs and commit audited access before disclosure.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Protect only the routing and private evidence required by the deployment.

- in_progress — Keep address routing and trusted IP evidence in narrow encrypted metadata projections for both modes. Exclude all sealed content. Record ADR 0035.

- in_review — PR #410 at a475a0e. Hosted run 51970995491 passed. Independent review assigned. Verify the contact and observed-address schemas, domain separation from sealed content and plaintext cleanup.

- changes_requested — Round 1 on PR #410. Mailbox validation accepts invalid domain labels.

- changes_requested — Fix 1 assigned at a475a0e. Enforce alphanumeric endpoints and 1–63 ASCII characters per domain label. Verify write and recovery denials alongside exact valid boundaries.

- in_review — PR #410 at 8373e2f. Hosted run 51975123670 passed. Independent review assigned. Recheck the full metadata boundary and round 1 mailbox denials for both writes and recovery.

- in_review — APPROVE. Hosted run 51975123670 passed. Round 2 approved. Encrypt exact delivery contacts and observed signing addresses separately from shared content. Verify provenance and audit access at integration.

- done — PR #410 squash-merged at 857c944. Round 2 approved. Encrypt exact delivery contacts and observed signing addresses separately from shared content. Verify provenance and audit access at integration.
