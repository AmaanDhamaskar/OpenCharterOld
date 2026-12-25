# M3-T47 Connect the optional model interpreter to confirmed simulator inputs

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T47-simulator-model |
| Base | milestone/M3 |
| Depends on | T22, T25, T40, T41, T115, T125 |
| Requirements | EQ-14, EQ-16, AG-2, AG-6, AG-7 |
| Security-sensitive | yes |

## Goal

Offer configured model-backed financing interpretation with the exact M2 confirmation and offline path.

## Scope

Integration of the T125 interpreter with private validated transport and the simulator question route, tests and docs/simulator-language.md. No arithmetic or changes to posting authority.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Pass only bounded question text through the T22 guarded model with separate instructions and strict M2 schema. Return editable proposals or explicit unsupported status. Reject unknown terms, computed answers, model-supplied identifiers, links, tool calls and requests to bypass confirmation. Preserve the offline fallback and source all explanations from the actual engine.
- [ ] Exercise disabled and mocked configured flows, budget denial, edited and cancelled terms, malicious question and output, grant revocation and absence of ledger writes. Confirm the exact calculation in a browser after explicit user action.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Close the M2 interpreter follow-up without exposing ledger data.

- todo — T115 verifies financing drafts against the offline interpreter. Preserve that check for offline answers and verify the optional path end to end, including explicit edits and confirmation. Never trust model output as evidence or repeat the provider call during verification.

- todo — Also depends on M3-T125. Use the guarded T125 implementation and keep independent deterministic verification.

- todo — T125 owns worker drafting. T47 owns simulator integration and browser confirmation.

- in_progress — Connect explicit simulator interpretation to T125 with authenticated T41 transport and independent T115 verification. Preserve the offline and editable confirmation paths.

- in_review — PR #370 at 5f5a342. Hosted run 51762927642 passed. Independent review assigned. Opt-in agent interpretation passed the authenticated browser flow with models disabled and no ledger writes.

- changes_requested — Round 1 on PR #370. Session fingerprint requires a decision record. A missing worker origin can leave the option visible.

- changes_requested — Fix 1 assigned at 5f5a342. Record decision 0024 for simulator session continuity and verify the transport configuration before offering the agent option.

- in_review — PR #370 at fd669a7. Hosted run 51766755337 passed. Independent review assigned. Round 2 checks transport configuration before offering agent interpretation. Decision 0024 covers the simulator bearer fingerprint.

- in_review — APPROVE. Hosted run 51766755337 passed. Round 2 approved. Explicitly confirmed edits produced 13 million diluted shares and zero ledger writes. The agent option requires valid worker transport.

- done — PR #370 squash-merged at add5d49. Round 2 approved. Explicitly confirmed edits produced 13 million diluted shares and zero ledger writes. The agent option requires valid worker transport.
