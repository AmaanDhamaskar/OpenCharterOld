# M2-T73 Load authorized instrument and consent links with a ledger snapshot

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T73-posted-evidence-reader |
| Base | milestone/M2 |
| Depends on | T24, T66, T71 |
| Requirements | EQ-4, EQ-5, EQ-8, EQ-11, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give both T27 and T29 the same checked view of existing evidence for T69. Keep a complete response with missing links distinct from an incomplete read.

## Scope

Only the shared server ledger reader and testable evidence helpers in packages/core, narrow adapter wiring for web and worker snapshot reads, tests and docs/equity-reading.md. T24 owns SQL. Coordinate any server subpath exports. No root export, client-facing code, service credentials or new dependencies.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T24 under the same verified caller grant and T66 snapshot checks. Send unique transaction row UUIDs in bounded pages. Check the full response against strict Zod shapes, company, actor, exact grant, cardinality, order and requested row IDs. Preserve exact document and version IDs and missing states independently. Attach by immutable transaction identity for the authorized server. Enforce deadlines, cancellation, decoded byte bounds, private origins, fixed errors, no redirects, no caching and no logs of data. Reject incomplete, ambiguous or unauthorized results as a whole. Keep ordinary T25 reads working.
- [ ] Test empty and multipage results, both link kinds, missing and stale evidence, same title, identity and version substitutions, malformed and truncated replies, cross-company denial, authority changes, cancellation, timeout and failure on the final page. Document how consumers pass the verified records to T21 and T69.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T24, T66, T71.

- in_progress — Executor assigned the shared T24 evidence read. Support TX_ and both stakeholder change events. Inject bounded decoding from the server caller so core stays independent of Equity. T60 exposes the T71 decoder.

- in_review — PR #144 at a2a083f. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49332637334 passed. The first run timed out in the existing Vault scope browser test. Rerunning the failed job on the same commit passed. Independent checks covered exact caller, grant, head and evidence pages with the T71 decoder.

- done — PR #144 squash-merged. The ordinary snapshot keeps its shape. T80 will bind web operations to the precise verified grant.
