# M4-T10 Store and verify an append-only signing journal

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T10-event-storage |
| Base | milestone/M4 |
| Depends on | T06, T09, T22, T32 |
| Requirements | SIG-7, SIG-9, REC-6, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Append immutable events against a serialized envelope head using the reviewed T32 byte and digest helpers.

## Scope

One new migration in supabase/migrations, rollback-only supabase/tests and docs/signing-journal.md. Use T06 vectors and T04 storage. Private implementation only. Public access, operation-specific issuance and concurrency harness are separate tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Record trusted UTC time, exact tenant, envelope, ordered sequence, event type, actor reference, commitments and previous event digest. Use a safe search path and explicit grants. Restrict appends to authorized private callers. Serialize writers and reject update, delete, duplicate sequence, invalid origins and cross-tenant input. Keep private details encrypted.
- [ ] Use the exact T32 helper on each append. Compare stored event and head digests against the same canonical format. Test continuity, ordering, tamper detection on a detached copy, denial of trigger bypass and tenant isolation. Preserve the real immutable journal throughout. Assert enabled unconditional history triggers through the catalog without executing destructive commands. Preserve frozen prefix checkpoints as later events append.
- [ ] RLS for every table and all four operations, all roles with positive and negative tests. No browser, Agent or direct service table access. Document anchoring, atomicity and query scope.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Third migration after the canonical vectors.

- todo — Also depends on M4-T22. Serialize the journal migration after field constraints.

- todo — Also depends on M4-T32. Use the verified T32 encoding and hash helpers directly.

- todo — T32 verifies SQL canonicalization. T10 handles journal storage and private appends, followed by T33 concurrency.

- in_progress — Build the private serialized append operation and immutable journal using T32. Match the recipient principal to assignment ID, keep a stable per-envelope sequence across reviews and test continuity and isolation.

- in_review — PR #422 at f988554. Hosted run 52004598307 passed. Independent review assigned. Check append serialization, scope, integrity, frozen prefixes, ACLs and RLS.

- changes_requested — Round 1 on PR #422. The journal excludes a UUID accepted by the recipient schema and canonical verifier.

- changes_requested — Fix 1 assigned at f988554. Align the unmerged migration with T09 and T32 while preserving exact origin checks. Add a rollback-only positive and wrong-scope control for the nil assignment.

- in_review — PR #422 at 218c991. Hosted run 52007958934 passed. Independent review assigned. Verify UUID compatibility and exact-scope rejection, continuity, ACLs and RLS.

- in_review — APPROVE. Hosted run 52007958934 passed. Round 2 approved. Private serialized appends match the canonical UUID domain and retain immutable event history across reviews.

- done — PR #422 squash-merged at 8634034. Round 2 approved. Private serialized appends match the canonical UUID domain and retain immutable event history across reviews.
