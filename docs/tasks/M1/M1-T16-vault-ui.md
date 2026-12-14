# M1-T16 Vault browsing, upload and version history

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T16-vault-ui |
| Base | milestone/M1 |
| Depends on | T07, T09, T28, T41, T45, T47, T48, T55 |
| Requirements | REC-3, REC-4, ROLE-2, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Replace the empty vault with a working scoped document workspace.

## Scope

apps/web vault UI and routes, authorized server actions, workspace navigation, relevant Playwright fixtures. No worker handlers or SQL changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Implement accessible upload, folder taxonomy, scope and privilege selection, version listing and new version. Preserve tag display. T71 owns the metadata editor and audited download controls. Surface a Legal entry point for eligible counsel without broadening directory permissions. Use per-request authorization, explicit file and request limits, safe file names, no untrusted HTML, and clear loading, validation, error and empty states.
- [ ] Use shared UI, keyboard and responsive support. Browser-test synthetic uploads, versions and folders, direct access denials and cross-role visibility. Use only an isolated backend. Keep room for search and review components.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T07, T09 and T28.

- todo — Reuse the T41 server queries for browsing, selected documents and version history. Retain T16 browser coverage for all operations.

- todo — Use the T45 internal metadata helper from a server action, and its POST route for original attachments. Browser coverage for the integrated workspace stays with T16.

- todo — Use the T48 upload route, T45 edits and downloads and T41 catalog reads. Exercise the real integration on T47 and keep UI-only browser checks runnable in CI.

- todo — T55 supplies catalog browsing and historical version navigation. T16 adds the upload, new version, tags, metadata edit and download controls plus end-to-end worker integration.

- todo — Split the T45 metadata editor and audited original download controls into T71. T16 owns all upload interactions, new versions and real upload browser checks. Keep the T55 entry points and use T47’s existing test discovery.

- in_progress — Executor assigned upload and append UI with T48. Test creation, retries, privilege and historical navigation on T47. T71 separately owns metadata editing and original downloads. Keep existing navigation and launcher configuration unchanged.

- in_review — PR #82 at 0319d0d. Fresh independent review assigned.

- changes_requested — Round 1 found unsupported AbortSignal.any in target browsers and a locked form during cancellation of a pending file read.

- changes_requested — First fix assigned for compatible upload deadlines and immediate file-read cancellation without sending a request.

- in_review — PR #82 at ab92936. Fresh second review assigned for request deadlines without AbortSignal.any, cancellation during a delayed file read and retry identity.

- in_review — APPROVE. Hosted run 49195266983 passed. Independent checks passed with 2,066 unit and 53 browser tests. The reviewer verified cancellation, timer cleanup and identical retry payloads.

- done — PR #82 squash-merged. Round 2 approved. Vault users can create documents and append versions with explicit scope and privilege controls.
