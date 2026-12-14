# M2-T13 Produce a validating deterministic OCF package and safe CSV

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T13-ocf-export |
| Base | milestone/M2 |
| Depends on | T12 |
| Requirements | EQ-1, EQ-2, EQ-11, REC-8, REC-9 |
| Security-sensitive | yes |

## Goal

Produce the official export file set and a separately labeled tabular export without altering stored OCF data.

## Scope

packages/equity package encoder and matching test fixtures and documentation. No web, new storage, automatic sharing or network changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Emit the pinned official manifest, all applicable typed files, stable identifiers, version and references. Revalidate before returning output. Preserve all supported metadata and values across decode, encode, decode. Avoid implicit numeric coercion. Keep CSV distinct from OCF and quote fields including quotes, line breaks and delimiters. Mitigate spreadsheet formula injection including prefixed controls.
- [ ] Test a multi-file round trip, deterministic bytes under defined ordering, unrelated tenants excluded by caller contract, malformed or missing references, decimal fidelity and spreadsheet edge cases. Document what round-trip equality means.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T12.

- in_progress — Executor assigned deterministic OCF and safe CSV export. Respect T12 limits and exact metadata. Verify emitted packages through T12 and preserve fields across regrouping. T15 separately checks object relationships.

- in_review — PR #124 at 1dd844a. Fresh independent review assigned.

- changes_requested — Round 1 blocked on two T12 inputs that cannot be exported under the same limits.

- changes_requested — Fix 1 assigned. Pack consecutive records efficiently and preserve the inclusive manifest boundary using deterministic compact names. Add both round trips.

- in_review — PR #124 at 84a8463. Both round trips now pass using consecutive packing and compact names. Independent second review assigned.

- in_review — APPROVE. Hosted run 49295229488 passed. Both prior regressions and independent 8 MiB manifest and CSV boundary checks passed.

- done — PR #124 squash-merged. Deterministic file packing, manifest revalidation and CSV protection approved in round 2.
