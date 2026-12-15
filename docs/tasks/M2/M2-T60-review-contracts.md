# M2-T60 Validate and bind proposal detail and decision results

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T60-review-contracts |
| Base | milestone/M2 |
| Depends on | T48, T56, T59, T12, T15, T13, T71, T72 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, ROLE-3 |
| Security-sensitive | yes |

## Goal

Supply the same strict server-only read contracts for the T28 storage adapter and T29 review UI. Keep transport, human confirmation and posting separate.

## Scope

New server-only subpath in packages/equity for verified proposal data and official OCF inputs, matching tests, package export and documentation. Coordinate dependency and lockfile changes. No public browser entry, network or UI changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Apply strict Zod validation to untrusted T48 scalar RPC responses and T22 decision receipts after exact bounded JSON decoding. Bind actor, grant, expected identities, operation, revision, counts, cursor and decision. Treat decision recovery and authority to execute separately. Never let a rejection or ambiguous result authorize work. Check every OCF payload with T05 and verify T59 digests on both full representations. Preserve microseconds and numeric tokens. Provide a narrow server export for T12, T15 and T54 to their worker callers.
- [ ] Exercise actual synthetic RPC shapes, exact matches, malformed or truncated replies, stale versions, cross-company, request, digest, decision, object and evidence substitutions, wrong intent, missing fields and oversized responses. Keep web and worker diagnostics fixed. Document how to combine these checks with full prior history and active authorization.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T48, T56, T59, T12, T15.

- todo — Also expose the T13 encoder in the dedicated server subpath. Wire web and worker workspace dependencies for T67 and T68. Accept bounded full T48 envelopes above a single file size without weakening T54 file validation.

- todo — Use T71 for bounded exact response decoding and T72 for metadata and decision checks. Own full pending and approved payload verification, T59 identities, server exports and workspace integration.

- in_progress — Executor assigned full pending and approved response checks and server exports. Reuse T72 and T59. Include both stakeholder change events in evidence handling. Coordinate web and worker workspace dependencies.

- in_review — PR #142 at 7840a73. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49328916681 passed. Independent recalculation of both PostgreSQL digests for native and imported fixtures passed. Node imports verified in both apps.

- done — PR #142 squash-merged. Full payload contracts approved in round 1. Server-only export supports admin review and worker execution checks.
