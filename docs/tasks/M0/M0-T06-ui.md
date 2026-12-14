# M0-T06 Accessible foundation components

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T06-ui |
| Base | milestone/M0 |
| Depends on | T01 for integrated checks |
| Requirements | ROLE-2, ADM-6 |
| Security-sensitive | no |

## Goal and acceptance criteria

Implement DESIGN 2–5 component set, theme tokens, focus and reduced-motion behavior on accessible primitives. Test keyboard dialogs, command palette, form controls and structured cards. Document accent choice. Design approval cards without preset approval. Include component tests and contrast checks.

## Scope and permitted files

packages/ui, design decision and only relevant manifest/lockfile integration. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](../STATUS.md) and the task review for lifecycle evidence.

- in_progress — Executor dispatched on independent UI package; T01 needed for integration.

- in_review — PR opened. 11 component browser tests passed in executor overlay; fresh review assigned.

- changes_requested — Round 1 found seven keyboard, citation, reflow and draft-state defects. Fix executor assigned on PR #7.

- in_review — Round 2 assigned on integrated branch 82f33b6, including all seven accessibility fixes.

- changes_requested — Round 2 confirmed the seven fixes. Final fix executor assigned for composed viewer reflow, Escape order and table focus visibility.

- in_review — Final UI fixes on PR #7 at 338d0fc. Review round 3 assigned.

- changes_requested — Two fix rounds resolved the earlier findings. I checked the drawer and CSS. Resizing hides the focus target. Split that interaction into T12 on PR #7 and hold T06 until the combined diff is approved.

- in_review — PR #7 includes the approved T12 interaction fix. Fresh review of the combined UI diff assigned.

- in_review — APPROVE after T12 integration. All earlier reproductions passed, including keyboard recovery after resizing. Independent review confirmed 24 component scenarios and both smoke tests.

- done — PR #7 squash-merged with the separately approved T12 drawer fix. T08 owns integration into the application.
