# M4-T286 Place and correct assigned fields on the member’s reviewed pages

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T286-signing-field-placement |
| Base | milestone/M4 |
| Depends on | T14, T16, T85, T92, T109, T121 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Provide an interactive field placement screen using the existing editor for an authorized member draft. Make exact placement usable with a pointer, keyboard and touch.

## Scope

Private member browser UI and tests under packages/signing/src/member-shell/, directly related apps/web/e2e/ tests, the new member spec entry in playwright.config.ts and docs/signing-field-editor.md. Follow docs/DESIGN.md and T109. Use a synthetic private host for tests. No Next routes, guest shell changes, permission changes, new dependencies, raw PDF parsing, live service, publication or external effect.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Apply the T121 GUID rule to document and signer label keys before matching, detect normalized duplicates and reject invalid keys. Prove valid mixed-case GUIDs bind to the intended draft and duplicate aliases fail in Chromium. Preserve exact page version and permission checks.

- [ ] Use T121 with only the current authorized page presentation and approved recipient labels. Keep the reviewed upright geometry accurate on zoom and resize. Support all five field kinds, precise numeric placement, pointer movement, selection, resize, signer reassignment, removal, undo and page switching. Make the active signer and document clear. Preserve page positions, grant exclusions and serial or parallel routing.
- [ ] Keep edits local. Distinguish incomplete placement, overlap and unavailable pages. Pass only a valid detached candidate for a separate review. No automatic send, share, signature or approval. Exclude viewer-only drafts. Deny unsupported sealed presentations. Retire the display and edits on authority loss, logout, navigation or a changed source. Never put private values into URLs, logs, caches, browser storage or captures.
- [ ] Use real Chromium interaction on synthetic pages with distinct grants. Test keyboard and touch alternatives to dragging, text zoom, small displays, reduced motion, light and dark themes, exact edge placement, grant and overlap errors, corrected review, stale controls and teardown. Document the host contract and remaining authenticated presentation checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Present the real T121 editor on a responsive member surface with no send authority.

- in_progress — Build the T121 member field placement surface and exercise keyboard, touch, exact placement, grant denials and retirement on private synthetic pages.

- in_progress — Add the new member spec to the root playwright.config.ts testMatch list. Keep every existing spec and browser security setting.

- in_review — PR #681 at 9df9ed8. Hosted run 53255708105 passed. Independent review assigned. Check T121 placement, exact grant and page binding, keyboard and touch interaction, and retirement.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #681. Minimum rectangles, coincident fields, ambiguous labels and stale-control test need correction.

- changes_requested — Fix 1 assigned at 9df9ed8. Preserve exact marker sizes, make duplicate overlap and repeated labels clear, and replay stale controls on an editable page in Chromium.

- in_review — PR #681 at 60bf8cc. Hosted run 53262182519 passed. Independent review assigned. Round 2 checks repeated labels, coincident fields, exact edge placement and stale controls on a different live page.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #681. Original four findings resolved. Canvas reset can interrupt retirement and unchanged moves consume undo history.

- changes_requested — Fix 2 assigned at 60bf8cc. Clear the UI even if canvas cleanup throws, document worker ownership, and keep undo for actual edits only. Test both in Chromium.

- in_review — PR #681 at 94c95a0. Hosted run 53268666784 passed. Independent review assigned. Round 3 checks transferred canvas retirement and no-op corrections against undo history.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #681. T121 lowercases draft identifiers while label lookup uses unnormalized keys.

- changes_requested — Rewrite assigned at 94c95a0 on PR #681. Use the same GUID normalization for approved display labels and draft identities. I compared the T121 input schema with labelsFor. T121 accepts upper-case letters in the GUID and lowercases the value. The picker indexes a map of those normalized IDs with the unchanged host key, denying a valid draft. The remaining issue has a small, independently testable correction. Require fresh independent approval before merge.

- in_review — PR #681 at 88cc151. Hosted run 53275192498 passed. Independent review assigned. Round 4 checks T121 label normalization, mixed-case bindings, rejected aliases and unchanged page authority.

- in_review — APPROVE. Round 4 on PR #681. Round 4 approved. Member field placement, exact label and grant binding, local editing, retirement and separate review on a synthetic host. Authenticated presentation remains gated.

- done — PR #681 squash-merged at ca82267. Round 4 approved. Member field placement, exact label and grant binding, local editing, retirement and separate review on a synthetic host. Authenticated presentation remains gated.
