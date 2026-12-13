# M1-T14 Audited page retrieval and term review operations

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T14-term-service |
| Base | milestone/M1 |
| Depends on | T12, T13, T39, T43, T50, T53, T60, T62 |
| Requirements | REC-4, REC-5, REC-6, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Expose typed worker endpoints for authenticated users to inspect source pages and confirm or dismiss suggestions.

## Scope

Worker document review handlers, registration and tests. Shared client interface through T07. No UI changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Recheck authorization and audit every sensitive read. Decrypt only the requested current version, validate stored proposal ranges against exact text and reject user-supplied source claims. Process explicit confirmation, correction or dismissal via T13 without overwriting original evidence.
- [ ] Return safe structured states including queued, unavailable, empty and failed. Test altered IDs, stale versions, malformed spans, revoked membership, duplicate submission and correct historical version access.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T12, T13.

- todo — Use T39 for audited derivative reads and status.

- todo — Use T43 to encrypt and authenticate each decision independently. See [decision 0011](../../decisions/0011-term-decisions.md).

- todo — Enforce the T13 decision contract, including a 512 UTF-16 unit limit per reviewed value and 16 KiB of ciphertext per decision. See decision 0011.

- todo — Use T50 to validate decrypted pages and ordered proposals before display and before each decision.

- todo — Use the verified T53 client for T13 and T39. Read and decrypt relevant evidence under current authority before accepting a review decision.

- todo — Use T60 for each encrypted decision and T50 to verify the immutable source material first. Keep all RPC and authority checks in T14.

- todo — Use T62 shared schemas for the review and decide handlers. Keep the browser response limited to one requested page of text and the bounded review list.

- in_progress — Executor assigned worker review and decision operations using T53, T50, T60 and T62. Verify evidence from audited reads, allow historical reads under current authority, and keep decisions current-head only. Echo the submission UUID only on a matching receipt.

- in_review — PR #76 at 020c1b1. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49152733677 passed. The independent review passed 1,975 unit tests, checked every exact-version read and verified the current-head guard on decisions.

- done — PR #76 squash-merged. T17 will exercise the review flow, including exact version and submission binding, in the browser.
