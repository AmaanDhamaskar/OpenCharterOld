# M4-T193 Author a fresh marked PDF from the exact reviewed background

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T193-signing-mark-writer |
| Base | milestone/M4 |
| Depends on | T29, T53, T54, T83, T84, T85, T86, T130, T134, T145, T150, T188 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Build a private single-signer preview document for one authorized slot. Preserve the exact normalized background and paint only the current signer's marks.

## Scope

Internal browser-compatible code and synthetic tests in packages/signing/src/pdf/ and docs/signing-marks.md. Use the injected T53 writer. No new dependencies, public API, source loading by the writer, complete signer assembly, new seal logic, deployment, UI or release.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept a bound T84 or T145 normalized set, exact checked review, original job signal, independently verified current assignment and complete T17 draft. Derive T188 privately for this job. Reject stale or detached inputs and ungranted slots. Never trust caller-supplied masks, dictionaries, geometry or operations. Require T150 clearance. Preserve other signers' blank fields. Preserve the separation of standard and sealed paths.
- [ ] Build a fresh exclusively owned T83 writer document from the exact checked background spans. Preserve page order, fractional boxes, encoded RGB stream bytes and exact background placement. Add the T188 page-local masks and operations in reviewed order after the background. Account for every object, stream, byte and page including previously consumed set budgets before allocation. Recheck the live binding across waits and before handoff. Keep job-owned buffers isolated, clear abandoned state and provide only an internal one-use writer handoff or fixed error. No display or confirmation authority.
- [ ] Serialize synthetic multi-page examples through the pinned writer and demonstrate T54 compatibility. Resolve actual page objects and compare boxes, background bytes, each dictionary, mask and command to independent expectations. Exercise all field kinds, empty pages, distinct signers, wrong slot, revoked or changed input, cancellation, limits and deterministic output. Document remaining full independent readback, pixel comparison, display and finalization gates, including the sealed marker rule.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use T188 under the checked job before the independent marked PDF reader.

- in_progress — Build one private preview from the checked background and exact T188 masks, with exclusive custody through serialization and cleanup.

- in_review — PR #588 at be0ab22. Hosted run 52620241894 passed. Independent review assigned. Check exact page and stencil bytes, budget enforcement and final writer custody.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #588. Teardown may trigger callbacks after the live check. Remaining budgets do not bound stencil allocation.

- changes_requested — Fix 1 assigned at be0ab22. Require callback-free successful cleanup and enforce the remaining allowances before staging the marks. Preserve T188 custody and cancellation tests.

- in_review — PR #588 at fa655af. Hosted run 52628651073 passed. Independent review assigned. Recheck callback-free cleanup and mask staging limits in addition to full writer scope.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #588. Output checks omit PDF framing before mask and background allocation.

- changes_requested — Fix 2 assigned at fa655af. Include object framing, xref and trailer in the preflight allowance. Test one-byte-short denial before staging.

- in_review — PR #588 at 59ffdc4. Hosted run 52635449548 passed. Independent review assigned. Verify exact framed sizing before payload allocations alongside prior fixes.

- in_review — APPROVE. Round 3 on PR #588. Round 3 approved. Writer checks the exact framed size before mask or background allocation and performs callback-free cleanup.

- done — PR #588 squash-merged at c71100a. Round 3 approved. Writer checks the exact framed size before mask or background allocation and performs callback-free cleanup.
