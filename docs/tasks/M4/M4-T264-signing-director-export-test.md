# M4-T264 Prove closure and verify the audited two-director export end to end

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | todo |
| Branch | task/M4-T264-signing-director-export-test |
| Base | milestone/M4 |
| Depends on | T06, T10, T37, T41, T62, T81, T231, T232, T246, T251, T253, T254, T257, T259, T260, T261, T262, T263 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Run the same committed two-director approval from pending state through verified export and tamper detection as a repeatable M4 exit test.

## Scope

Synthetic fixtures under scripts/db/, scripts/signing/ and packages/signing/src/, existing isolated CI checks and docs/signing-director-journey.md. No new production behavior, privileged runtime, public routes, real inputs, private logs or artifact uploads.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] From T253 use both directors' actual committed receipts and T257 checked views. Keep one identity for the approval, T254 frozen review, T251 candidates, T259 human sealing decision, disposable certificate, T260 receipts, T261 protected finals, T246 certificate, T262 closure and T263 export. Exercise the T232 native path with real CMS and independent PDFBox and OpenSSL verification on that exact set. No substitution of a separate successful fixture for the exported files.
- [ ] Exercise every standard case under Configuration and verification in docs/signing.md. Demonstrate the pending and closed states, one closure on replay, rejection of other directors, crossed contacts and late replacement, no publication on failed issuance, and denial to revoked administrators. Verify each authorized PDF after encrypted reopen and require failure for a changed covered byte, different trust anchor and crossed receipt. Verify the certificate itself and its saved completion prefix after export.
- [ ] Read the committed journal and independently captured checkpoint and count. Verify the live append-only protections. Alter only an isolated copy of a view or consent, truncate its tail and substitute another tenant’s event. Require failure for each. Keep private traffic in isolated processes, run bounded CI and document the reproducible commands, actual evidence and any simulated trust, UI, mail or renderer observations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Unify the first three exit assertions on one synthetic approval.
