# M2-T53 Authorize and audit a download of one ledger revision

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T53-export-audit |
| Base | milestone/M2 |
| Depends on | T24, T25 |
| Requirements | EQ-1, EQ-2, EQ-11, REC-9, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Supply T31 with the exact authorized export context and durable audit receipt. The T25 projection intentionally excludes private journal fields and the import manifest context.

## Scope

One migration after T24 and SQL tests, docs/equity-export-authorization.md. No change to ledger or proposal write permissions, no general access to private journals.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Bind a download to an explicit authenticated company, actor, exact active grant id and version, ledger head and format. Check current T04 ledger read scope under the company lock. Return only required metadata of the posted import for OCF export, preserving manifest comments and civil dates separately from objects. Never return private proposal data or records from another company. Define the handling of subsequent native changes and native-only ledgers.
- [ ] Record the authorized export with minimal audit metadata before release. Fail on stale revisions or grants, foreign requests, invalid formats and audit failure. Exercise every role, anonymous callers, grant loss and reinstatement, exact context handling and atomic rollback. No network delivery.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T24, T25.

- in_progress — Sole migration executor assigned export authorization and audit, preserving exact import context. Recheck caller grant and ledger head under lock before release.

- in_review — PR #143 at 4397dda. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49329716393 passed. All 21 database suites passed with rollback. Verified manifest scope, role, grant reinstatement and atomic audit.

- done — PR #143 squash-merged. Export authorization approved in round 1. T76 will bind the exact grant during the ledger read and clarify its role in the documentation.
