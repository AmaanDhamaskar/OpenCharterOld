# M4-T273 Prepare one pending grant signing source from a bound Equity issuance

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T273-signing-pending-grant-source |
| Base | milestone/M4 |
| Depends on | T89, T236, T237 |
| Requirements | SIG-8, EQ-1, EQ-2, EQ-3, EQ-5, EQ-7 |
| Security-sensitive | yes |

## Goal

Give the pending-grant workflow the exact checked native source and provenance needed for the T237 review. Follow ADR 0060 and docs/signing-grants-handoff.md.

## Scope

Private server-only modules and tests under apps/web/lib/equity/ and docs/signing-grants-handoff.md. Use the existing Equity and OCF engine. No public API, schema, persistence, UI, signing, proposal submission, posting, arithmetic changes or new dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept only an explicit pending grant preparation with the exact proposer grant, trusted cutoff, tenant, bound current ledger revision and ordered pre-signing Vault evidence. Check the original and fresh authorized selection, admin or Equity-scoped member, exact instrument and separate consent references and their independent source observations. Require one original option or direct RSA, no financing or other batch. Fail closed on malformed, crossed, stale or ineligible inputs.
- [ ] Use NativeIssuanceDraft and buildNativeIssuanceBytes. Apply the existing official OCF validation, references and previewEquityPosting against the retained ledger. Preserve the exact native bytes, SHA-256 and distinct OCF transaction, security, issuer and holder IDs, stakeholder row UUID, source reviewer and cutoff required by T237. Keep monetary amounts exact. Reject a posted issuance or a lossy reconstruction. Leave identity reservations and the separate signing and Equity decisions to their own transactions.
- [ ] Cover both eligible issuance types, non-ASCII identifiers where supported, exact decimal spelling, different bytes, stale grants, unauthorized roles, missing references, changed evidence, invalid OCF, collisions and capacity errors. Use synthetic authorized snapshots. Keep source material, identities and bytes out of errors and logs. Document the exact private input trust and later reservation checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prepare an independently validated pending grant source without sending or posting.

- in_progress — Verify the pending grant source against an authorized ledger and the existing native OCF builder and preview.

- in_review — PR #662 at 22beb2d. Hosted run 53140109710 passed. Independent review assigned. Review native OCF bytes and provenance, authorized selections and independently checked evidence.

- in_review — APPROVE. Round 1 on PR #662. Round 1 approved. Verified exact option and direct RSA bytes with current evidence. Admission still needs company-locked reservations.

- done — PR #662 squash-merged at 6f5cde6. Round 1 approved. Verified exact option and direct RSA bytes with current evidence. Admission still needs company-locked reservations.
