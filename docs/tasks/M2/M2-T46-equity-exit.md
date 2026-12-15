# M2-T46 Prove the M2 OCF and published SAFE exit tests

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T46-equity-exit |
| Base | milestone/M2 |
| Depends on | T14, T30, T31, T34, T35, T36, T37, T39, T42, T45, T52, T133, T137, T139, T143, T144, T145, T146 |
| Requirements | EQ-1 to EQ-17, REC-8, REC-9, ADM-6 |
| Security-sensitive | yes |

## Goal

Provide a repeatable end-to-end Equity exit walkthrough with the real web, worker and isolated Supabase.

## Scope

Synthetic demo fixtures, tests, isolated browser harness and docs/DEMO.md. No edits to implementation arithmetic, upstream schemas or golden expectations.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Run all golden tests and the production simulator at the published T03 example. Check exact outputs, including a changed input. Exercise explicit approval of an OCF import, export the company via UI, validate every file against T01 and reimport into an independent empty fictional company without loss. Compare complete normalized object sets, links, identifiers, amounts and cap totals.
- [ ] Include denied write, rejected import, isolated scenario and holder visibility tests. Respect existing auth logging controls, use synthetic credentials in memory and verify cleanup. Document the standalone command and full suite, reproducible assumptions and known integration limits.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T14, T30, T31, T34, T35, T36, T37, T39, T42, T45.

- todo — Include exact reordered allocation checks. Compare ExactValue results by ratios or .compare, including nested trace entries.

- todo — Include the T133 production navigation when exercising the UI exit path and verify T03 exact output with reordered input using ratio comparisons.

- todo — T137 reconciles the technical guide with production storage and replay. Preserve T133 navigation and verify the exact T03 results and full OCF round trip.

- todo — T139 covers the intermittent keyboard focus test exposed by PR #227. Include the full UI browser suite in the exit verification.

- todo — Include T143 sign-out verification alongside T139 keyboard focus and the full production exit walkthrough.

- todo — Include the T144 setup recovery test with the existing full suite and the production exit walkthrough.

- todo — Include both T145 callback privacy checks in the clean exit suite together with T144 recovery and all browser tests.

- todo — Verify the full exit suite includes T146 administrator identity tests, T145 callback privacy and T144 recovery.

- in_progress — Assigned M2 exit verification. Exercise the real approved Lumen OCF export, validation and second-company import, published SAFE arithmetic through production navigation, denials and isolation. Document the standalone walkthrough.

- in_review — PR #243 at 356a9fc. Hosted run 49626692425 passed. Independent review assigned on the complete Lumen round trip and the published and edited SAFE scenarios. The milestone review will repeat the exit test after integration.

- in_review — APPROVE. Hosted run 49626692425 passed. Round 1 approved. Lumen payloads and capitalization matched across two approved UI imports and an export. The SAFE simulator closed at 17,946,273 shares and 18,394,930 with the edited round.

- done — PR #243 squash-merged at b9de4fa. Round 1 approved. Lumen payloads and capitalization matched across two approved UI imports and an export. The SAFE simulator closed at 17,946,273 shares and 18,394,930 with the edited round.
