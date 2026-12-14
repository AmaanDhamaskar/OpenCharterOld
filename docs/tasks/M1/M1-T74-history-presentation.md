# M1-T74 Describe historical states and event changes for the timeline

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T74-history-presentation |
| Base | milestone/M1 |
| Depends on | T51, T52, T57, T58, T72 |
| Requirements | REC-6, REC-10, ROLE-4 |
| Security-sensitive | yes |

## Goal

Give the T22 page readable field labels and values for an authorized T58 reconstruction and its change events. Keep presentation separate from the page, authorization, event replay and source navigation.

## Scope

Only internal TypeScript presentation helpers and tests under apps/web/lib/history/presentation* and a new docs/history-presentation.md. No routes, React components, package APIs, database access or changes to existing helpers.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Accept only server-held, already validated history results or their typed events. Describe the state at the chosen cutoff for profile, people, organizations, appointments, documents with immutable version history and decision status, and manual obligations where present. Reflect the cutoff state, including historical names, without fetching current records. Preserve exact source version, actor and event identifiers for T22 and distinguish privilege and unconfirmed extraction from a human decision.
- [ ] Provide readable event titles and field labels for before and after values, including manual evidence and recorded decision metadata. Preserve meaningful null, absent and empty states, UTC microsecond instants and unambiguous civil dates. Output plain data for escaped rendering, with no links, raw JSON, speculative reads, content, reviewed values or diagnostics. T22 owns links verified by T72.
- [ ] Test every event family, edits, same-title versions, absence and empty states, privilege labels, precise times, historical corrections and evidence, and guard against unintended fields reaching display. Use synthetic examples and document the internal interface. Keep the change reviewable.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Separate the pure state and change presentation from the interactive T22 timeline.

- in_progress — Executor assigned typed, server-only presentation of T58 history snapshots and changes. No UI shell or navigation changes.

- in_review — PR #92 at 3f52077. Fresh independent review assigned.

- changes_requested — Round 1 found mutable placeholder objects shared across independent history results. A reviewer reproduced cross-company display contamination in synthetic calls.

- changes_requested — First fix assigned for isolated placeholder values, cross-company regression tests and plain-text citation documentation.

- changes_requested — Resumed first fix after workspace restart. Verify the preserved changes and test isolation of placeholder values across results.

- in_review — PR #92 at 7ceb85c. Fresh second review assigned for cross-company isolation and manual citations.

- in_review — APPROVE. Hosted run 49212241185 passed. Reviewer passed 2,228 unit tests, including cross-company result isolation.

- done — PR #92 squash-merged. Round 2 approved. Typed snapshots and change details preserve exact references for T22.
