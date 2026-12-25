# M3-T43 Connect the persistent agent panel to authenticated workspaces

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T43-assistant-shell |
| Base | milestone/M3 |
| Depends on | T41, T42, T69, T75, T118, T119, T120 |
| Requirements | AG-1, AG-2, AG-5, AG-9, ROLE-2 |
| Security-sensitive | yes |

## Goal

Make the assistant available through the authenticated app shell with a working cited answer flow.

## Scope

Shared apps/web workspace shell, panel and T118 source integration via T119, browser tests, disposable browser worker configuration and docs/assistant.md. No inbox logic or new permissions.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Connect the toolbar and command palette, focus restoration and responsive panel across authenticated navigation. Restrict workspace choices, refresh authorization and clear responses after navigation across grants, sign-out and browser history restoration. Trusted citations must open the exact authorized record. Use the real production worker with models disabled for deterministic walkthroughs.
- [ ] In an isolated browser prove a Lumen cap-table question reveals the correct cited answer, follow the citation, exercise a document reference, draft, incomplete answer, cancel and operator denial. Cover keyboard, compact viewport, reduced motion, sign-out and explicit private worker activation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Provide a real user path to a checked answer.

- todo — Exercise the T63 and T64 path through the disposable Supabase gateway and real worker. Confirm a ready document in the selected workspace is returned, follow its exact citation, and verify a different workspace is excluded. This covers the nested PostgREST projection from the T63 review.

- todo — Also depends on M3-T69. The gateway can return a successful read even if its transaction rolls back. Prove durable audit behavior separately from the browser assertions in T43.

- todo — Also depends on M3-T75. Give T36’s real gateway exercise its own test change after T69. T36 owns worker composition, T75 verifies real pagination and authority.

- todo — Also depends on M3-T118. Connect T86 through T118. Exercise the exact ledger row and document span using live workspace authority.

- todo — Wire T118 source display, T42 context resets and T41 transport. Keep integrated browser tests with the production worker.

- todo — Also depends on M3-T119. Use the T119 transport and its reset behavior for requests and source inspection. Verify T41 pre-stream denial in the integrated app.

- todo — T119 connects the T41 response and the T118 reader under live authority. Keep T43 focused on the shell, authorized request options and real-user walkthrough.

- in_progress — Connect T119 and T118 with real worker and shell navigation. Verify keyboard focus after a request selection. T119 run 51690855735 attempt 2 timed out at packages/ui/e2e/assistant-panel.spec.ts line 94. Check that panel test and synchronize on actual focus restoration before Tab without weakening assertions.

- blocked — PR #351 at 6f840db. Hosted run 51699211654 passed 95 browser cases but failed both real assistant reads. Both runs stayed running with no journal entries. Diagnose the worker before resuming this branch.

- blocked — Also depends on M3-T120. Resume the existing PR after T120, then verify both cited answers, draft, incomplete answer, cancellation and all access checks.

- blocked — PR #351 at 6f840db awaits M3-T120 for both assistant reads. Runs 51713956612 and 51714286409 also reproduced the separate focus failure at assistant-panel.spec.ts:94 on branches without T43. Verify the existing Request focus synchronization in this PR when resuming.

- in_progress — Resumed PR #351 at f730d3e after integrating prerequisites. T120 and T121 merged. Verify both real responses and the Request combobox focus synchronization.

- in_review — PR #351 at bc6fd86. Hosted run 51734439634 passed. Independent review assigned. Real Lumen and Vault citation flows passed after preserving the authenticated request context for final stream checks.

- changes_requested — Round 1 on PR #351. Validate the options payload, restore focus after resizing and isolate repeated browser attempts. Verify history and sign-out while an answer is visible.

- changes_requested — Fix 1 assigned at bc6fd86. Address all four findings with focused coverage. Retain the real production worker walkthrough.

- in_review — PR #351 at a633e42. Hosted run 51741269317 passed. Independent review assigned. Recheck all four findings. The production worker and 169 browser tests passed.

- changes_requested — Round 2 on PR #351. Empty OCF lists with the PostgREST empty content range block all assistant options for administrators.

- changes_requested — Fix 2 assigned at a633e42. Accept that range for a verified empty collection only. Exercise first use before posting and preserve existing authority and range checks.

- in_review — PR #351 at 51220e4. Hosted run 51745084540 passed. Independent review assigned. Recheck pre-posting access and PostgREST range handling.

- in_review — APPROVE. Hosted run 51745084540 passed. Round 3 approved. Real worker verified Lumen at 9,250,000 outstanding shares, exact citations, first-use options, authority changes, sign-out and keyboard behavior.

- done — PR #351 squash-merged at a4a4bf1. Round 3 approved. Real worker verified Lumen at 9,250,000 outstanding shares, exact citations, first-use options, authority changes, sign-out and keyboard behavior.
