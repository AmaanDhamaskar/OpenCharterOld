# M1-T75 Check milestone folders and task links in CI

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T75-task-layout |
| Base | milestone/M1 |
| Depends on | none |
| Requirements | Owner instruction on task organization, AGENTS.md §6 and ORCHESTRATION.md §3 |
| Security-sensitive | no |

## Goal

Keep the owner’s milestone folder convention verifiable in a fresh checkout. Check the actual repository with the existing Vitest suite so future branches cannot accidentally add a flat task file or break navigation from the ledger. This is a build convention across all product requirements. It changes no product behavior.

## Scope

A small Vitest test under scripts/ and a short note in docs/CI.md only. Use Node built-ins. No dependencies, workflow changes, edits to task or review files or changes to runtime code.

Work only in these areas, their tests and directly related documentation. Follow the [task file convention](../../agents/ORCHESTRATION.md#3-task-files). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Verify that task files under docs/tasks follow M<n>/M<n>-T<nn>-<slug>.md with the same milestone in the folder, filename, task heading and Milestone field. Keep STATUS.md and TEMPLATE.md at the shared root. Treat milestone and task numbers as variable, including multi-digit milestones. Do not hard-code existing task counts or restrict unrelated documentation.
- [ ] Check a one-to-one match between task IDs in STATUS.md and task files, with relative paths that point to the exact file. Report the offending ID or path on failure. Leave historical review prose and external URLs alone.
- [ ] Exercise representative failures using small in-memory examples or a temporary fixture without changing the checkout. Verify the current full ledger passes and document the existing command that runs the check.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 3

The task is to enforce the repository’s file layout and links. Keep validation specific to the task template and the existing ledger tables. Parsing unrelated notes as control syntax caused false positives. Use the table structure to isolate the first column and leave ordinary Notes text alone. The check need not implement a general Markdown renderer. Preserve the earlier fixtures and document the supported format.

- [ ] Recognize task-like filenames and headings regardless of case, then require the uppercase ID and the milestone directory in the canonical path.
- [ ] Require a single unambiguous Milestone value in the template table. Reject conflicting duplicate rows.
- [ ] Handle the reviewer’s escaped literal in a Notes cell without losing the next entry. Include the three round 3 regressions and run against all current task files.

## Log

- todo — Requested by owner. Independent of ongoing browser checks.

- in_progress — Executor assigned a small repository test for the owner’s folder convention and relative task links. Keep the check independent of milestone and task counts.

- in_review — PR #93 at 71ca824. Fresh independent review assigned.

- changes_requested — Round 1 identified gaps with hidden or formatted ledger entries, uppercase file extensions and equivalent relative paths.

- changes_requested — First fix assigned to cover all three findings with small fixtures. Keep validation specific to the documented task tables and avoid new dependencies.

- in_review — PR #93 at 59f7824. Fresh second review assigned to check the repository, path normalization and hidden and emphasized rows.

- changes_requested — All 95 task files passed round 2 checks. Two fixture cases revealed hidden metadata and literal comment markers affecting subsequent rows.

- changes_requested — Second fix assigned. Read the visible heading and Field/Value table from each task. Keep a literal comment marker in a code span from hiding the next ledger entry.

- in_review — PR #93 at ef11f86. Fresh third review assigned to verify template metadata, inline code and all 95 task links.

- changes_requested — After two fixes I read the full 0460279 diff. Hosted run 49224180128 passed. Rework detection around the template and first ledger column. Executor assigned.

- in_review — PR #93 at c960dd3. Fresh fourth review assigned after narrowing detection to the template and the Task column.

- changes_requested — Round 4 verified all 95 task files and previous regressions. The Task column still skips a lowercase duplicate or dangling ID.

- changes_requested — First fix after the rewrite assigned. Apply the canonical ID check to every task cell, including lowercase duplicates and missing targets.

- in_review — PR #93 at b1cb65e. Fresh fifth review assigned to check the documented layout and ledger format, including lowercase duplicate and dangling IDs.

- changes_requested — Round 5 confirmed the current layout and uppercase checks. An unmatched trailing underscore in a link label passed validation.

- changes_requested — Second fix after the rewrite assigned. Require an exact label with only paired optional formatting. Keep the supported syntax narrow and test stray punctuation.

- in_review — PR #93 at dda0b47. Fresh sixth review assigned to verify task paths, canonical labels and all previous findings against the documented format.

- in_review — APPROVE. Hosted run 49229167074 passed. The independent reviewer verified all 95 files and the regressions from rounds 1–5. I read the final diff and verified the 198 local links.

- done — PR #93 squash-merged. The existing unit suite now enforces milestone folders, matching metadata and one ledger link per task. Keep STATUS.md and TEMPLATE.md at the shared root.
