# M1-T72 Verify exact source links for workspace history

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T72-history-sources |
| Base | milestone/M1 |
| Depends on | T41, T51, T52, T55, T57, T58, T63 |
| Requirements | REC-6, REC-10, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Separate per-event source verification from the T22 timeline. Offer links only after a current access check on the exact version, preserving historical provenance when the head changes.

## Scope

New server-only helper in apps/web/lib/history, its unit tests and history documentation. Use existing readers, helpers and paths. No UI, public APIs, SQL, workers or new endpoints.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use an authorized T58 result and one selected event, with trusted tenant, actor and workspace from the page. Reject mismatched inputs. Resolve only references from that event, including Record charter and bylaws before and after, appointment sources, Compliance evidence and vault sources. Never take arbitrary document references from the browser. Recheck both user and company with T41. Verify exact version and parent where supplied, current workspace and privilege. Return only verified T55 exact-version paths and necessary safe locators. Do not substitute the current head or expose inaccessible metadata.
- [ ] For decision references check the precise recorded decision and proposal index under T63’s audited read before linking. Return no document content or reviewed values. Document how T22 invokes this only for an explicitly selected event, with no speculative reads. Bound work and time per selection. Leave unresolved links unavailable on missing, denied, malformed or ambiguous evidence.
- [ ] Test access and identity changes, cross-company and workspace mismatches, privileged evidence, exact historical versions after an append, incomplete or mismatched decision provenance, repeated references, missing sources and deadlines. No unscoped queries, caching or sensitive diagnostics.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T41, T51, T52, T55, T57, T58, T63.

- in_progress — Executor assigned one-event source resolution under current access. Use T41 with expected user and tenant, T63 only for selected decisions, and T55 paths.

- in_review — PR #84 at ca82ba5. Fresh independent review assigned.

- changes_requested — Round 1 requires a test of the shared deadline during an audited T63 read that follows a successful metadata lookup.

- changes_requested — First fix assigned to cover expiry during the second stage of a decision source check.

- in_review — PR #84 at d32f861. Fresh second review assigned after adding a regression for the shared ten-second selection deadline across metadata and the audited read.

- in_review — APPROVE. Hosted run 49193993101 passed. Independent review verified the shared deadline and 2,093 passing tests.

- done — PR #84 squash-merged. The helper resolves exact source links for an explicitly selected event. T22 owns timeline integration.
