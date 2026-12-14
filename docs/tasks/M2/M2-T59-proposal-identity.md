# M2-T59 Verify the exact database batch and proposal digests

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T59-proposal-identity |
| Base | milestone/M2 |
| Depends on | T06, T47, T54 |
| Requirements | EQ-1, EQ-2, EQ-4, ROLE-3 |
| Security-sensitive | yes |

## Goal

Split the shared integrity check out of T27 and T29. The worker validating an approved batch and the web server presenting it must verify that the exact ordered objects and evidence they received have the identity recorded by PostgreSQL.

## Scope

Only internal packages/equity/src/ocf proposal identity helper and tests, independent synthetic PostgreSQL vectors and docs/equity-proposal-identity.md. No package exports, SQL migrations, server calls, transport parsing, new dependencies or decision handling. T60 will expose the helper for validated server data.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Given validated bounded JSON from T05 and T54 and exact proposal metadata, compute and verify both T06 and T47 SHA-256 digests. Match PostgreSQL 17 UTF-8 JSONB text, property order, quoting, exact revision bigint and epoch timestamps at full microsecond precision. Use the existing limits and reject unsupported inputs without echoing content. Keep this distinct from original wire file digests. Require the caller to provide independently expected identities.
- [ ] Pin synthetic known answers obtained independently from the SQL functions in a rollback-only test. Cover native and import, multiple objects, optional metadata, reordered keys and arrays, Unicode, integer-like keys, escaping, decimal strings, revisions above JavaScript safe integer, fractional timestamps and single-field changes to company, proposal, grants, intent, evidence and import context. Document the allowed input domain and failure behavior.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T06, T47, T54.

- in_progress — Executor assigned independent verification of PostgreSQL digests over validated JSON. Use isolated synthetic SQL vectors and keep package entry points untouched.

- in_review — PR #122 at 14ac824. Fresh independent review assigned.

- changes_requested — Round 1 confirmed all PostgreSQL digests but found aggregate validation rejected valid boundary and multi-file proposals.

- changes_requested — Fix 1 assigned. Apply independent limits to each section without losing validation or bounding work too late. Test maximum native input and multi-file import with PostgreSQL answers.

- changes_requested — PR #122 at 0b0e24a. Integrated T12 for the multi-file package regression. Fix 1 assigned on this base.

- in_review — PR #122 at 0d1b837. Fix 1 verified 25 PostgreSQL digest pairs, including the text limit and a multi-file import. Independent second review assigned.

- in_review — APPROVE. Hosted run 49291264935 passed. 25 synthetic digest pairs matched PostgreSQL 17. Independent inclusive 8 MiB boundary checks passed.

- done — PR #122 squash-merged. Bounded exact digests matched 25 PostgreSQL vectors after round 2.
