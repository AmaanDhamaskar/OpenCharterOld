# M1-T10 Company profiles and role history persistence

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T10-record-tables |
| Base | milestone/M1 |
| Depends on | T03, T24, T26 |
| Requirements | REC-1, REC-2, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Store a current tenant profile and dated leadership appointments with tenant-safe references.

## Scope

Next SQL migration and SQL tests, record schema documentation. Align with T03 and the M0 events model. Split by table group if tests and schema exceed reviewable scope.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T26 tenant-qualified directory identities. Enforce valid civil dates and role ranges, profile references to only allowed versions and registered agents. Do not store equity data. Use existing M0 identity and scope helpers and protected grants. No cross-company joins or links that disclose privileged metadata.
- [ ] Require four-operation policies and positive and negative role tests per table. Record actor, source, timestamp and before/after snapshots transactionally. Guard actor and company, reject forged changes and cover denial and historical reconstruction. Document the event format.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T03, T24 and T26. Directory storage has its own review in T26.

- in_progress — Executor assigned the next migration. Profile sources must be visible to all Record readers. Require current authority and exact version references.

- in_progress — Split by table group as planned. Complete the current profile with registered agent, nonprivileged Record version links and full event history. T37 owns all appointment storage, ranges and tests.

- in_review — PR #39 at 2ab176f. Fresh reviewer assigned for profile authority, sources and replayable history. Dated role appointments are in T37.

- in_review — APPROVE. Hosted run 49057207631 passed. Six migrations and nine SQL suites passed with rollback. Independent review verified Record authority, protected sources and append-only history.

- done — PR #39 squash-merged. Company profiles use tenant directory references and only eligible Record document versions. T37 follows for appointments.
