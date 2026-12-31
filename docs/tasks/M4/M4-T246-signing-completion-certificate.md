# M4-T246 Build and authenticate the private standard certificate of completion

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T246-signing-completion-certificate |
| Base | milestone/M4 |
| Depends on | T06, T07, T15, T41, T43, T77, T79, T116, T117, T231, T232 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Build a bounded private certificate of completion for one fully signed standard review, verified final document set and exact completion checkpoint.

## Scope

Private server-only TypeScript and tests under packages/signing/src/ and docs/signing-completion-certificate.md. Follow docs/signing.md and docs/signing-stages.md. No public API, routes, SQL, release, activation, new dependencies, ledger change, approval closure or sealed data.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the T79 review and T231 complete signing history with an independently authenticated completion checkpoint and a matching completed event. Resolve exact signer identities from the reviewed and verified contact evidence, including both required directors if linked. Require one T43 evidence record for each signed event. Use T15 under the exact independent context. Preserve trusted signing and consent times, address or explicit unavailability, provenance, consent and signature references and the reviewed retention terms. Document the required sensitive-read audits.
- [ ] Bind each reviewed source and rendition in slot order to its exact finalization, independently verified issuance, historical certificate identity, completed artifact version and measured hashes using T41. Reject mixed attempts and incomplete sets. Encode and authenticate the private certificate under T07 certificate scope and its own resource with the authorized envelope key. Validate on reopen. Keep the completion head and count stable under later journal extensions. No general release or access to another signer's evidence.
- [ ] Exercise a synthetic two-director multi-document case, event tamper, later export, missing or duplicate signer, crossed address, contact or consent evidence, wrong slot or certificate, unverified output, oversize and malformed data. Verify fixed failures, bounds, no sensitive diagnostics, no leaked inputs and round trip. Specify the atomic completion and subsequent scoped export checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify a private completion snapshot independently of later export events.

- in_progress — Build the private standard certificate on the verified history and completion checkpoint. Reuse the merged T251 fixtures and retain private custody.

- in_review — PR #649 at 194006e. Hosted run 52943021927 passed. Independent review assigned. Authenticated certificate round trip at the saved completion checkpoint. T261 and T262 own assembly and publication.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #649. Bind the certificate to the exact T234 verification operation.

- changes_requested — Fix 1 assigned at 194006e. Compare the independent consent record with the exact T198 receipt and journal event even when the same assignment has two successful verifications.

- in_review — PR #649 at b0e07c8. Hosted run 52950351966 passed. Independent review assigned. Checks the exact successful verification cited by consent on creation and reopen.

- in_review — APPROVE. Round 2 on PR #649. Round 2 approved. The protected completion certificate binds the exact consent and verification pair on creation and reopen. T262 supplies the audited reader.

- done — PR #649 squash-merged at f294663. Round 2 approved. The protected completion certificate binds the exact consent and verification pair on creation and reopen. T262 supplies the audited reader.
