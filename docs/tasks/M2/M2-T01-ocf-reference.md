# M2-T01 Pin and verify official Open Cap Format schemas

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T01-ocf-reference |
| Base | milestone/M2 |
| Depends on | none |
| Requirements | EQ-1, EQ-2, REC-8, REC-9 |
| Security-sensitive | yes |

## Goal

Provide an independently checkable offline copy of all official schema files for OCF v1.2.1.

## Scope

Only packages/equity/ocf-schema/, scripts for updating and checking the reference files, matching unit tests, the narrow formatter exclusion for exact upstream bytes, README licence disclosure and docs/decisions/0014-ocf-reference.md. No package manifest, lockfile, application validators, engine code, upstream code, real samples or other upstream files beyond the schema directory, licence and necessary notices.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Verify tag and immutable commit in 0013 with the official repository. Preserve exact upstream files and required attribution. Include the upstream licence and a full notice with original locations, document its unusual terms and label the schemas as separate third-party specification material. Never modify the published technical specification. Report any unmet licence requirement before publishing.
- [ ] Provide a reproducible maintainer-only update procedure, bounded to trusted official sources and an explicit release. Verify paths, integrity, attribution, completeness and schema identities offline in the standard test suite. Exercise missing, altered and extra entries. No downloading in runtime, regular installs or tests. Do not check out unrelated upstream files.
- [ ] Record provenance and dependency choices. Exclude only the unmodified upstream reference files from formatting. Do not weaken other CI checks.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment.

- in_progress — Executor assigned the separately licensed official schema files, attribution and offline integrity checks. Keep the unmodified upstream material separate from application code.

- in_review — PR #101 at 37403b9. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49259603276 passed. Independent release reproduction, licence, attribution and SHA-256 inventory passed. 2,362 tests passed.

- done — PR #101 squash-merged. OCF v1.2.1 pinned. All 188 schemas independently matched. Separate Schema and Documentation License 1.0.1 with required notices.
