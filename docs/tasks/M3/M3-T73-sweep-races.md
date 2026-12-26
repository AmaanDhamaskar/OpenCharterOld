# M3-T73 Prove sweep dispatch under concurrent changes

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T73-sweep-races |
| Base | milestone/M3 |
| Depends on | T67, T72, T87 |
| Requirements | AG-3, AG-6, AG-9, AG-10 |
| Security-sensitive | yes |

## Goal

Exercise schedule and event delivery on competing connections at the database boundary.

## Scope

T67 disposable database race harness, its CI registration and docs/sweep-races.md. No migration or production changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use synchronized concurrent connections against the real migrations. Race due ticks with each other, relevant events, pause and revocation. Assert the T31 and T72 deduplication contracts, no lost eligible changes and no new dispatch under invalid authority after a wait.
- [ ] Prove tenant isolation, deterministic barriers, bounded waiting, synthetic inputs, no secret or payload output and no destructive database operations. Register with hosted checks without removing existing coverage.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify overlapping schedule and event transactions after both producers land.

- todo — Also depends on M3-T87. Use the same verified local image and keep T87 preflight checks when adding the seventh race suite.

- in_progress — Verify event, due tick and first-claim races with synchronized transactions, including active attempts, pause and revocation. Preserve T87 image setup and all existing checks.

- in_review — PR #312 at 53fb376. Hosted run 51570216781 passed. Independent review assigned. Check real barriers, exact database postconditions and ACL and RLS denials for the private test fixture.

- changes_requested — Round 1 on PR #312. RLS and SELECT denials can mask unintended table and column grants.

- changes_requested — Fix 1 assigned at 53fb376. Verify effective ACLs separately for every role and exercise mutation RLS independently from SELECT privileges on the isolated fixture.

- in_review — PR #312 at 6fb2a1a. Hosted run 51573947618 passed. Independent review assigned. Round 2 checks independent privilege and policy assertions plus all sweep concurrency cases.

- in_review — APPROVE. Hosted run 51573947618 passed. Round 2 approved. Seven concurrent suites passed including overlapping event and tick delivery, first claim and retry, pause and revocation. Fixture ACLs verified separately from policies.

- done — PR #312 squash-merged at c9cfdd7. Round 2 approved. Seven concurrent suites passed including overlapping event and tick delivery, first claim and retry, pause and revocation. Fixture ACLs verified separately from policies.
