# M4-T170 Match native content order and all stream payloads to preflight

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T170-signing-qpdf-streams |
| Base | milestone/M4 |
| Depends on | T50, T59, T61, T75, T94, T99, T131, T157, T158, T164, T165, T169, T178 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Complete step 7 of native agreement, using T178's verified unique stream measurements and resolving every content reference in order. Keep full syntax comparison separate.

## Scope

Private C++17 under apps/worker/src/signing/pdf_qpdf_native_* with scripts/signing/pdf_qpdf_native_* and the T138 sandbox. Include implementation paths in both triggers of .github/workflows/pdf-inspector.yml and update docs/signing-inspector-release.md. Synthetic inputs only. No new dependencies, production listener, PDF release, new command line paths or change to T82 staging denials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Resolve the exact original Contents forms before helpers including missing, single, direct array, indirect array and empty. Match every occurrence and repeat to the frame and native getPageContents after original resource checks. Enforce the closed profile and a unique consistent role for every stream including shadowed images. Reject orphaned or missing streams. Recheck identity and warning state around any helper access.
- [ ] Bind each occurrence to T178's verified measurement for the same native owner, object and frame. Preserve every unique stream check from T178 including hidden images. Keep the exact original page order. Detect changed ownership or measured length. Reject warnings and discard provisional results on failure.
- [ ] Preserve T178 unique totals and bound repeated decoded page occurrences, separators and remaining set limits separately. Carry measured page lengths to the syntax gate. Test mixed streams, shadowed images, missing and empty contents, repeat and order changes, wrong but internally consistent claims, malformed or trailing records, per-document and ordered-set limits, cancellation and late warnings. Use only bounded synthetic data in the T138 sandbox with fixed private diagnostics. Exercise the actual T61 to T94 and T139 to T164 pipeline on x86-64 and arm64. Keep the existing T75 baseline and T82 release denials. Document remaining gates and keep staging disabled.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Include every declared image and ordered contents occurrence.

- todo — T178 covers unique payloads. Require those results for the ordered contents comparison.

- in_progress — Match native content occurrences against T178 measurements. Correct the T178 pipeStreamData documentation link and monitor native reruns.

- in_review — PR #566 at 83a59ed. Hosted run 52477222374 passed. Independent review assigned. Inspector 52477221954 passed after a qpdf metadata retry. CMS 52477221966 passed. Review original page order and repeated measurements.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #566. Same-length stream replacement can invalidate T178 measurements without changing object identity.

- changes_requested — Fix 1 assigned at 83a59ed. Prove original payloads remain unchanged through the handoff including shadowed images. Bound the checks and cover same-length replacements.

- in_review — PR #566 at 5e212d6. Hosted run 52483372161 passed. Independent review assigned. Round 2 verifies raw payload agreement after native helper access. Inspector 52483372200 passed on retry, CMS 52483372179 passed.

- in_review — APPROVE. Round 2 on PR #566. Round 2 approved. Repeated native contents match actual stream bytes after helper use. Both architectures rejected same-length replacement.

- done — PR #566 squash-merged at decb370. Round 2 approved. Repeated native contents match actual stream bytes after helper use. Both architectures rejected same-length replacement.
