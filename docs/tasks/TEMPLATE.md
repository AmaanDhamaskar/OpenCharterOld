# M<n>-T<nn> <title>

<!-- Save as docs/tasks/M<n>/M<n>-T<nn>-<slug>.md and link from docs/tasks/STATUS.md. Remove this comment. -->

| Field | Value |
| --- | --- |
| Milestone | M<n> |
| State | todo |
| Branch | task/M<n>-T<nn>-<slug> |
| Base | milestone/M<n> |
| Depends on | <task ids or none> |
| Requirements | <IDs from docs/PRODUCT.md> |
| Security-sensitive | yes / no |

## Goal

<One paragraph: what exists after this task that did not exist before, and why.>

## Scope

In:

- <item>

Out:

- <item deliberately left for another task>

## May touch

- <packages or paths>

## Must not touch

- <packages or paths>

## Acceptance criteria

- [ ] <checkable statement, ideally a named test or command>
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` pass
- [ ] <`pnpm test:db` / `pnpm test:e2e` if relevant>
- [ ] Documentation updated where behaviour changed

## Notes for the executor

<Pointers to the relevant sections of ARCHITECTURE.md, DESIGN.md, SECURITY.md; known pitfalls.>

## Log

<Orchestrator appends: dispatch, review verdicts, merge, decisions.>
