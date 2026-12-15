# M2-T31 Provide audited OCF and CSV downloads

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T31-package-download |
| Base | milestone/M2 |
| Depends on | T13, T25, T28, T53, T76, T82, T117 |
| Requirements | EQ-1, EQ-2, EQ-9, REC-9, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give an authorized user a complete export from a single checked ledger revision.

## Scope

Protected Equity download actions, tests and docs/ocf-export.md. Permit a narrow re-export of the existing T13 encodeEquityCsv function from packages/equity/src/server.ts and clarify collection order in docs/ocf-download-archive.md. No sending, guest sharing, new arithmetic or SQL.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T13 for all calculations and serialization. Preserve official filenames and data. Provide a complete usable package and safe CSV with clear revision and scope. Enforce download authority, record an audit event, and recheck identity, current grant and revision. Send only on explicit request, no cache, no cross-origin or speculative access and no raw contents in diagnostics.
- [ ] Test exact version and filename handling, complete export and round trip, spreadsheet safety, denied users, partial data, grant loss, audit failure and accessible download status.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T13, T25, T28.

- todo — Use T53 for the authorized manifest metadata and audit record, then recheck the current grant and ledger revision before release.

- todo — Use T76 for the exact authorized export and audit receipt. T31 owns assembly, final check and protected delivery.

- todo — Honor T82 export bounds. Use whole-second UTC generated_at for native additions after an import to keep retained metadata within its verified limit.

- todo — Use T117 inside the T76 callback for OCF and T13 encodeEquityCsv for CSV. Coordinate exposing the existing CSV function from the equity server entry before dispatch.

- todo — Coordinate the T13 server export with T40. Use T117 inside T76. Document that the package uses a fixed collection order and preserves ledger order within each collection.

- in_progress — Assigned protected downloads on an independent Equity route. Reserve the T13 CSV server export. T35 owns the shared dashboard link.

- in_review — PR #209 at 7644a67. Hosted run 49520372863 passed. Fresh independent review assigned.

- changes_requested — Round 1 found a supported class with 400 holdings can exceed the CSV budget by repeating its name.

- changes_requested — Fix 1 assigned on 7644a67. Keep every holding and stable identifiers, bound the display labels and preserve T13 safety. Test both repeated class and holder names. No package changes.

- in_review — PR #209 at d0bfc6a. Hosted run 49524145685 passed. Fresh round 2 review assigned for bounded labels and T13 batches with exact IDs.

- changes_requested — Round 2 verified the size fix but found spreadsheet escaping can conflate two distinct IDs.

- changes_requested — Fix 2 assigned at d0bfc6a. Use a reversible text representation for both ID columns. Test formula-like and literal apostrophe pairs, preserve maximum length IDs and document decoding.

- in_review — PR #209 at ab3c96e. Hosted run 49527775437 passed. Fresh review 3 assigned for reversible identifiers and full export coverage.

- in_review — APPROVE. Hosted run 49527775437 passed. Round 3 verified audited OCF and CSV, 512 exact ID round trips, 400 holding rows and maximum-length fields.

- done — PR #209 squash-merged at 651b3f3. Round 3 verified audited OCF and CSV, 512 exact ID round trips, 400 holding rows and maximum-length fields.
