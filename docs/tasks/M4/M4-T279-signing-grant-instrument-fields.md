# M4-T279 Verify committed signatures on the reviewed grant instrument

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T279-signing-grant-instrument-fields |
| Base | milestone/M4 |
| Depends on | T17, T89, T218, T231, T236, T237, T245, T249, T276, T278 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Check each required instrument signature against the protected fields of the corresponding committed grant signer before candidate preparation and later handoff.

## Scope

Private grant-specific code, T218 standard signing field helpers and tests under packages/signing/src/ and docs/signing-grants-handoff.md. No change to public APIs, v1 behavior, browser delivery, SQL, activation, publication or Equity writes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the T278 complete authenticated v2 prefix, exact scope and T236 coverage. Use the T218 opening and T17 validation logic on only the matching protected T245 submissions for the full T249 receipt set. Validate sizes before opening. Check every required instrument signature placement on the correct document, version, slot and assignment, including when the consent is also signed.
- [ ] Bind the resulting private checks to the exact immutable field set and the verified signer and instrument identities for subsequent standard drawing and independent Equity receipt validation. No raw field, key or mailbox output. Preserve one-use drawing custody, fixed errors, bounds, key handling and all v1 controls. Document downstream authority, publication and Vault checks.
- [ ] Test both profiles, the two-PDF missing instrument signature case of ADR 0060, wrong assignment or receipt, stale review, swapped evidence, edited field kind or value, extra or missing entry, reordered input, mutation and a valid multiple-party set. Use synthetic encrypted inputs.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Require the grant instrument itself to carry all mandatory signatures.

- in_progress — Match the complete grant signature history to the protected instrument fields. Check the actual required signer and instrument for both profiles.

- in_review — PR #672 at 98cdea6. Hosted run 53190338276 passed. Independent review assigned. Check the required instrument placements, authenticated fields, one-use drawing and independent binding for both grant profiles.

- in_review — APPROVE. Round 1 on PR #672. Round 1 approved. Instrument signature fields reconciled for posted and pending grants with one-use drawing and independent receipt recheck. Hosted rerun 164725078336 passed.

- done — PR #672 squash-merged at 68c54c9. Round 1 approved. Instrument signature fields reconciled for posted and pending grants with one-use drawing and independent receipt recheck. Hosted rerun 164725078336 passed.
