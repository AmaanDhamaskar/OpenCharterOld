# M1-T71 Edit vault metadata and download exact originals

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T71-vault-actions-ui |
| Base | milestone/M1 |
| Depends on | T16, T35, T41, T45, T47, T55 |
| Requirements | REC-3, REC-4, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Complete the vault interactions on top of T16 by exposing T45’s metadata and original attachment controls. Follow [the web contract](../../vault-actions.md).

## Scope

Vault views, forms, server actions, focused tests and browser fixtures under apps/web. No worker, launcher, global workspace shell, package API or database edits.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide an accessible title, folder and tag editor using T45. Capture the authorized render target, head and metadata revision. Only submit the editable fields. Preserve existing workspace, immutable privilege and safe display of untrusted metadata. Show normalization, invalid input, stale edits and unavailable outcomes clearly. Never silently resubmit after an ambiguous failure.
- [ ] Provide a same-origin POST control to download the exact selected original including historical versions. Use validated filenames and audited worker retrieval. Do not expose keys, file bytes, sensitive titles or error details in logs, URLs or diagnostics. Handle access changes without leaking other scopes.
- [ ] Test keyboard, mobile layout, tag add and clear, title and folder edits, stale concurrent metadata and head changes, denials and current and historical attachment retrieval on the disposable worker-backed stack. Verify byte identity and exact matching audit rows without saving attachments to disk. Preserve T16 upload and T55 navigation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T16, T35, T41, T45, T47, T55.

- in_progress — Executor assigned metadata editing and audited original downloads on the T16 vault pages. Verify exact historical bytes and audit events in the disposable worker suite. Preserve T16 uploads and T55 navigation.

- in_review — PR #88 at a5884d4. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49202040247 passed. Independent checks passed with 59 browser tests. Each permitted download matched the original bytes and had one audit row. Both controls denied access after revocation.

- done — PR #88 squash-merged. Metadata editing and exact original downloads are available under current authority.
