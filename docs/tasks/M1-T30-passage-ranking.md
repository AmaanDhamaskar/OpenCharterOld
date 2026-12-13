# M1-T30 Offline ranking for authorized document passages

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T30-passage-ranking |
| Base | milestone/M1 |
| Depends on | none |
| Requirements | REC-4, ROLE-4 |
| Security-sensitive | yes |

## Goal

Implement the offline ranking portion of T15 independently of the authorization and storage path. Work on a bounded batch of passages in memory. The future T15 handler is solely responsible for selecting authorized, audited, nonprivileged documents before supplying any content.

## Scope

Internal apps/worker/src/documents/ranking*.ts modules and unit tests plus docs/vault-ranking.md. No manifests, public package APIs, bootstrap, handlers, data access, persistence, provider calls or network. Use only fictional passages. Follow decision 0007.

## Acceptance criteria

- [ ] Rank full-text and semantic matches with stable tie-breaking and exact source references for each result, including page and original UTF-16 start and end. Support multiple documents, repeated matches and Unicode. No HTML. Keep the ranking comparable across batches with documented query, passage and batch limits. Do not silently truncate searchable material.
- [ ] Offline semantic ranking must demonstrate related concepts without literal query overlap. Include a small measured relevance test on synthetic governance and financing examples with distractors. Document the method, unsupported concepts and limitations. Provide a typed embedding adapter accepting a mock implementation, validate dimensions and numeric results, and define explicit failure states. No live models or provider SDKs.
- [ ] Keep inputs immutable and handle invalid or empty queries and no results. Never process, embed or count a privileged item. Reject unexpected data before passing text to an adapter. Keep identities and permissions independent of untrusted content, with no logging. T15 applies strict Zod validation and authorization at the request boundary. Document the handoff and internal types.
- [ ] Frozen install, lint, typecheck and unit tests pass. Apply SECURITY.md section 5. Aim for one reviewable PR under 600 changed lines.

## Log

- todo — Split from T15 so ranking quality and access control receive separate testing.

- in_progress — Executor assigned the pure ranking module and relevance checks. T15 must still authorize each candidate and audit content access.

- in_review — PR #33 at 4f08a62. Fresh reviewer assigned for ranking, source ranges and privilege exclusion. The offline adapter covers four English concepts.

- changes_requested — Round 1. Queue a fix for the inclusive cosine threshold and a regression with the default embedding adapter.

- changes_requested — First fix executor assigned to preserve the inclusive cosine threshold at floating-point boundaries.

- in_review — PR #33 at 75e0653. Fresh reviewer assigned to recheck the cutoff, stable ordering and privilege exclusion.

- in_review — APPROVE. Hosted run 49053919153 passed. All 368 unit tests passed. The reviewer independently checked 225 comparisons including 32 exact-cutoff cases.

- done — PR #33 squash-merged. The offline ranker covers four English concepts. T15 still owns authorization, auditing and search integration.
