# M2-T39 Display only the verified holder’s holdings and documents

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T39-holder-view |
| Base | milestone/M2 |
| Depends on | T38, T81, T94, T107, T108, T114, T115, T119, T123, T131 |
| Requirements | EQ-7, EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Show an individual holder their authorized positions and vesting with narrow source access.

## Scope

Holder-specific server and UI route, mapping controls, narrowly authorized worker reads if needed, tests and docs/holder-access.md. Split new database or transport needs before implementation.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Derive the holder from the authenticated user and current company. Use the narrow projection without loading broader ledger content into the browser. Display own holdings, vested and outstanding grants and links to expressly authorized holder documents. Make admin grant and revoke steps explicit. No user-supplied ID can expand visibility.
- [ ] Test two unrelated holders, foreign company, grant revocation, access without broad Equity scope, stale and denied document reads, visible content and serialized response redaction. No guest expansion or exposing other holders.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T38, T36.

- todo — Use T81 for explicit admin decisions and current mapping checks. Recheck the exact grant at delivery.

- todo — Use T94 for lookup and explicit admin mapping decisions. Show exact verified identities and the effect before confirmation. T38 rechecks access independently.

- todo — Use T107 for the worker projection and T94 for mapping controls. Bind every web call to the original signed-in session and recheck before releasing holder data.

- todo — Use T108 to discover and recheck exact authorized instrument versions. Require the current M1 audited vault download and check binding at delivery. Holders without separate document access retain the T38 position view.

- todo — Use T114 for instrument discovery and final confirmation around the M1 audited download. No service credential in web code.

- todo — Use the T115 active holder checks in addition to T107 and T114.

- todo — Use T119 for holder-only positions. Keep T114 document checks independent of the projection.

- todo — Use T123 for server-only instrument choices and delivery. Check T114 deployment prerequisites and cover the actual authorized and denied paths in the browser.

- todo — T131 supplies the explicit administrator controls at /equity/holder-access. T39 owns the holder route and verification of T119 positions, T123 instrument choices, delivery and revocation. No company-wide ledger reads for the holder.

- todo — Retired the T36 dependency. T119 and T123 supply the isolated holder data, so T39 must avoid company-wide grant queries and components. Use a separate route with no shared shell changes. T131 handles administrator decisions.

- in_progress — Assigned holder-only route and browser tests, using T119 positions and T123 authorized document choices. Use T131 for setup and revocation. T133 owns shared navigation.

- in_review — PR #220 at f626597. Hosted run 49548200833 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49548200833 passed. Verified 41 units split into 17 vested and 24 unvested. Same opaque document choice delivered before revocation and denied afterward. Separate holder retained access. Hosted rerun 152560298697 passed.

- done — PR #220 squash-merged at 9092d88. Verified 41 units split into 17 vested and 24 unvested. Same opaque document choice delivered before revocation and denied afterward. Separate holder retained access. Hosted rerun 152560298697 passed.
