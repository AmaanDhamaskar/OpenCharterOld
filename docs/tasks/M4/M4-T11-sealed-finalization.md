# M4-T11 Reconcile sealed confirmation and recipient access

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T11-sealed-finalization |
| Base | milestone/M4 |
| Depends on | T01, T02, T03, T07, T08, T14, T15 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-5, SIG-6, SIG-7, SIG-9, ROLE-5, FR-20 |
| Security-sensitive | yes |

## Goal

Set one unambiguous finalization procedure across the signing and PDF contracts before issuing a certificate. Avoid giving any recipient an unassigned artifact or another signer's private evidence.

## Scope

Documentation only. Reconcile docs/signing.md, docs/signing-pdf.md and relevant sections of docs/ARCHITECTURE.md. Record the resolution in docs/decisions/0033-sealed-finalization.md with links to 0027, 0028 and the draft validator. Preserve existing decision history.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind the exact candidate set to prior individual signatures and a separate, current administrator authorization. Require every applicable signer to review and explicitly confirm their candidate bytes. Make the initial sealed profile support a single common document access set across all signers. Reject narrower sealed combinations before upload unless separately isolated. No other party's private certificate or routing evidence in that set. Keep standard ordered and parallel signing and viewer-only delivery distinct.
- [ ] Explain how earlier ordered signers reverify for the final step after all signatures. Preserve a frozen evidence prefix while permitting authorized later view and final-confirmation events. Resolve replay, replacement, changed permissions, stale or lost sessions, revocation and partially completed issuance. Cover actual document limits, unreadable and overlapping marks, candidate blinding and certificate changes. Include a testable two-signer example. Apply the lowest applicable byte, field and document limits across the accepted plan, placement, PDF and sealed formats. Map input, normalized, candidate and final bytes to unique immutable authenticated contexts. Flag additional purpose bindings for implementation where needed. No silent reuse of an input context for a candidate.
- [ ] Reconcile the neutral guest landing URL and invitation fragment with the architecture, and the signing IP evidence requirement with mandatory notice and truncated analytics. Define separate private signing evidence, retention, encrypted metadata and browser-only content. Address the standard payload helper and the separate company-protected delivery metadata boundary. Identify a single authoritative contact and IP projection per action. Preserve the exact issuance-token check in decision 0028 and the authoritative director bindings from decision 0027. Map the limits of server assertions to exact user-facing warnings. No change to human authorization or the default-off setting.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Reconcile the PDF and signing decisions before sealed finalization.

- todo — Match the accepted cryptography and placement limits as well as the signing and PDF decisions.

- todo — Wait for both metadata and standard payload formats before reconciling the shared signing guide.

- in_progress — Reconcile guest access, sealed confirmation, private evidence and issuer authorization in ADR 0033. Align with the reviewed limits and T15.

- in_review — PR #414 at 410ec63. Hosted run 51980797101 passed. Independent review assigned. Check consistency of the two-step confirmation, credential, receipt and private evidence rules.

- changes_requested — Round 1 on PR #414. Require independent verification against signed fields, prevent partial issuance disclosure, separate private key scopes and clarify owner-only certificate activation.

- changes_requested — Fix 1 assigned at 410ec63. Correct all four findings and trust wording. Include changed-mark and partial retrieval tests. Keep signer-private data out of the common key scope.

- in_review — PR #414 at f074058. Hosted run 51985431098 passed. Independent review assigned. Recheck all four findings including changed marks and private staging through complete assembly authorization.

- in_review — APPROVE. Hosted run 51985431098 passed. Round 2 approved. Enforce own-field verification and private staging. Recheck the designated assembler at final ciphertext acceptance during integration.

- done — PR #414 squash-merged at eb8ab61. Round 2 approved. Enforce own-field verification and private staging. Recheck the designated assembler at final ciphertext acceptance during integration.
