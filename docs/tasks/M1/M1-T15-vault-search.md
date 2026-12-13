# M1-T15 Authorized full-text and semantic document search

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T15-vault-search |
| Base | milestone/M1 |
| Depends on | T12, T14, T30, T39, T50, T53 |
| Requirements | REC-4, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Search authorized documents by text and meaning and return ranked, source-linked snippets.

## Scope

Worker document search and T30 ranking integration, tests and handler registration. No external providers, browser code or new database migration without coordination.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Limit the candidate set by tenant, live authority, scope and nonprivileged status before processing. Never include privileged text, titles, embeddings, counts or snippets. Audit access before decryption. Bound work and paginate results without silently truncating eligible documents.
- [ ] Provide lexical and semantic retrieval with measurable offline evaluation including related concepts with no shared surface terms. Use T30’s offline ranking and tested adapter. Recheck exclusions and ranking across real batches. Document limitations and practical bounds. Return stable ordering, precise locators and safe snippets. Test no results, invalid queries, different roles, revocation and cross-tenant data.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T12, T14 and T30.

- todo — Use T39 for authorized keyset paging and audited reads.

- todo — Use T50 for authenticated text after decryption. Do not read proposal or decision values for search.

- todo — Use the T53 search candidate and audited text RPCs, and T50 for authenticated page validation.

- in_progress — Executor assigned bounded lexical and semantic search. Use T53 for current eligible heads and audited text retrieval, T50 to validate the pages and T30 to rank passages. Keep keyset pagination explicit and return exact version and page locators.

- in_progress — T53 pages by eligible document ID. Merge all T30 passage batches within each bounded candidate window. Preserve comparable scores and an explicit continuation across windows, even when no passage matched. T18 must distinguish partial results and order the matches loaded so far.

- in_progress — Scope includes shared pure search schemas, response binding, comparator, types and tests in packages/core for T18. Keep them compatible with both strict vault transports. No changes to the T62 contract or existing ranking weights.

- in_review — PR #77 at 9ed31ad. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49160006255 passed. The independent run passed 1,988 unit tests, checked exclusion before decryption and verified bounded continuation, exact locators and offline semantic scoring.

- done — PR #77 squash-merged. T70 resolves the scoped version path. T18 orders matches across loaded two-document windows and shows when the search can continue.
