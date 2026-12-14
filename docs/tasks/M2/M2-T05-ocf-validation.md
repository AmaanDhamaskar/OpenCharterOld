# M2-T05 Validate every OCF object and file offline

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T05-ocf-validation |
| Base | milestone/M2 |
| Depends on | T01, T02 |
| Requirements | EQ-1, EQ-2, REC-8, REC-9 |
| Security-sensitive | yes |

## Goal

Build the trusted offline schema validator used before any OCF posting and during import and export.

## Scope

packages/equity validation module, validator registration and fixtures, package and lockfile, tests, docs/decisions/0016-ocf-validation.md only. No edits to upstream files, no runtime URL or filesystem lookups from input.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use an established maintained draft-07 validator and necessary formats. Pin and document compatible versions. Register the entire pinned release offline by canonical ID, including nested and versioned definitions. Select official object and transaction schemas by object_type, and known file schemas explicitly. Reject unknown types, supplied schema overrides and ambiguous responses. No data mutation, defaults, coercion, format weakening or remote resolution.
- [ ] Keep the pure engine entry free of validator code and runtime I/O. Expose a separate validation entry and document bundling. Bound depth, size and diagnostics, reject dangerous or lossy inputs, preserve exact decimal strings and never expose payload data in messages. Cover invalid types, reference resolution, dates, adversarial keys, representative objects, manifest and file cases. Compile all applicable entry schemas in CI.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T01, T02.

- in_progress — Executor assigned offline validation and separate equity package entry. Check all 188 v1.2.1 schema registrations including versioned dispatchers. Document new dependency pins and licences.

- in_progress — The official anyOf dispatcher permits shared v1 and v2 grant fields. Preserve common-shape grants without inferring a version. Reject conflicting schema choices and mixed incompatible variants. Cover both cases in tests.

- in_review — PR #106 at 98e636e. Fresh independent review assigned.

- changes_requested — PR #106 round 1 requests precise date-time and email formats, and rejection of boxed primitive values whose serialization can change the validated payload.

- changes_requested — Fix 1 assigned on PR #106. Enforce draft-07 format contracts and JSON stability with offline regressions.

- in_review — PR #106 at 06a0809. Fix 1 checks RFC 3339, SMTP mailbox grammar and JSON stability. Independent second review assigned.

- changes_requested — Round 2 confirmed prior JSON and timestamp fixes. Duplicate __proto__ string values evade AJV uniqueness, and the SMTP profile excludes RFC 5322 comments.

- changes_requested — Fix 2 assigned. Use prototype-safe uniqueness and draft-07 RFC 5322 addr-spec syntax for stored contacts. No SMTP transport limits or DNS checks. Exercise comments and folding whitespace and name the exact grammar in the decision.

- in_review — PR #106 at 92d66b1. Fix 2 enforces uniqueItems using canonical JSON and checks RFC 5322 addr-spec including folded whitespace. Independent third review assigned.

- in_review — APPROVE. Hosted run 49271649742 passed. All 188 schemas and 66 public mappings independently checked. CI passed on retry after the compact leadership navigation timeout tracked by T55.

- done — PR #106 squash-merged. Offline OCF v1.2.1 validator, exact JSON checks, prototype-safe uniqueness and draft-07 stored contact grammar.
