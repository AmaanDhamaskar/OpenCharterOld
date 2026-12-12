# M0-T12 Focus recovery across navigation breakpoints

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T12-drawer-focus |
| Base | task/M0-T06-ui |
| Depends on | T06 workspace layout |
| Requirements | ROLE-2, ADM-6 |
| Security-sensitive | no |

## Goal

Preserve keyboard position when a compact navigation drawer closes after resizing. The compact trigger disappears at the desktop breakpoint. See T06 review round 3.

## Scope

Only packages/ui/src/records.tsx and focused packages/ui/e2e regression tests. No public interface changes or unrelated controls. This PR stacks on T06 so the component and tests remain together. Review it independently before merging it into T06, then verify T06 again against the milestone.

## Acceptance criteria

- Open Navigation at 320px with the keyboard, resize to 768px while open, close with Escape and verify focus on the visible workspace sidebar control. Tab must continue logically. Cover other dismissal paths where applicable.
- Preserve ordinary compact Escape return, destination focus and full desktop operation. Exercise a transition with reduced motion.
- Frozen install, lint, standalone typecheck, unit and browser tests pass.

## Log

- todo — Narrow follow-up to T06 review round 3. Stack on the UI branch and include both approvals in the milestone.

- in_progress — Executor assigned to restore focus when resizing a workspace with the drawer open.

- in_review — PR #12 at e6b97d0 targets the UI branch. Independent review assigned for focus recovery and regression coverage.

- in_review — APPROVE. The regression failed as expected before the fix. All 24 UI and two smoke scenarios now pass.

- done — PR #12 squash-merged into the T06 UI branch after independent approval. Its final integration into M0 goes through PR #7.
