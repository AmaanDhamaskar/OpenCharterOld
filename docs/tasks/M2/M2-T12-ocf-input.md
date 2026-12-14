# M2-T12 Decode bounded OCF file packages without lossy conversions

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T12-ocf-input |
| Base | milestone/M2 |
| Depends on | T05, T54 |
| Requirements | EQ-1, EQ-2, REC-8 |
| Security-sensitive | yes |

## Goal

Read official file packages with a single manifest and exact, verified references to sibling files.

## Scope

packages/equity offline OCF package decoder and tests, fixture files, docs/ocf-packages.md. No SQL, file upload endpoint or write operations.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Accept a bounded set of named bytes. Use strict UTF-8 and JSON with duplicate-key detection, bounded depth, exact safe numbers and preserved strings. Never fetch URLs or follow filesystem paths. Check manifest version, required files, counts, file types, checksums if present, unexpected or missing data, nested or ambiguous names, duplicate IDs and cross-file mismatches.
- [ ] Validate against T05 and preserve all supported fields, object order and issuer identity. Generate synthetic positive and negative cases with safe fixed errors. Invalid inputs produce no partial result. Document limits and handling of optional sections and extensions.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T05.

- todo — Use T54 for raw JSON bytes and T05 for validation. Own the file collection, manifest, integrity and package checks.

- in_progress — Executor assigned offline file set integrity and manifest validation. Use T54 and T05. Preserve the exact OCF fields, only verify MD5 as legacy file metadata, and never resolve network or filesystem names.

- in_review — PR #119 at 092817b. Fresh independent review assigned.

- changes_requested — Round 1 found issuer adjustments can name an issuer other than the manifest issuer. Queue fix 1 to enforce exact package identity.

- changes_requested — Fix 1 assigned. Require exact issuer equality on every relevant transaction and test matching and mismatched identifiers.

- in_review — PR #119 at 508936f. Fix 1 enforces issuer equality across files. Matching, mismatched and case-only identifiers covered. Independent second review assigned.

- in_review — APPROVE. Hosted run 49284824399 passed. Full decoder and regression review passed including exact issuer IDs, case sensitivity and raw byte limits.

- done — PR #119 squash-merged. Offline package verification, exact issuer and metadata retention confirmed. A read-only TypeScript type for nested frozen values remains optional.
