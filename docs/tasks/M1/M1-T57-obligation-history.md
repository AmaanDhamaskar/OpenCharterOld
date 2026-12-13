# M1-T57 Replay manual obligations and their closing evidence

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T57-obligation-history |
| Base | milestone/M1 |
| Depends on | T20, T51, T54 |
| Requirements | REC-6, REC-7, REC-10, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Reconstruct a Compliance occurrence and its exact evidence at an inclusive UTC cutoff from T20 events. Follow [the event contract](../../manual-obligations.md).

## Scope

Internal pure helpers and tests under apps/web/lib/compliance. Reuse the T54 schemas where appropriate. No network, migrations, changes to public exports or UI.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Accept an explicit company, cutoff and authorized nonprivileged Compliance event projection. Validate the full input and order by UTC instant at microsecond precision and event ID. Produce each historical occurrence with its revision and the ordered timeline with actor, time, before, after and source. Keep owner, actor and closing evidence IDs even after a later revocation or document version. Never include document bodies or infer current authority.
- [ ] Match the SQL writers for creation, edit and terminal completion. Reject broken or duplicate chains, changes after completion, inconsistent source or actor, wrong tenant, workspace or privilege and malformed values without exposing input in errors. Test these cases and same-time ordering, date boundaries, edits, recurrence and evidence with faithful fixtures. Document how T58 verifies completeness and T22 checks current access.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T20, T51, T54.

- in_progress — Executor assigned obligation replay using the approved T54 schemas where appropriate. Keep exact evidence and the owner and actor IDs.

- in_review — PR #64 at 1a3166a. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49110337381 passed. 1,066 unit tests passed. History preserves the exact owner, closing evidence and revision chain at UTC microsecond precision.

- done — PR #64 squash-merged. T58 will load authorized history and T22 will verify exact evidence links.
