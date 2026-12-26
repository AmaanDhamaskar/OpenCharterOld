# M4-T34 Bind each guest invitation verifier to one purpose and assignment

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T34-invitation-storage |
| Base | milestone/M4 |
| Depends on | T10, T13 |
| Requirements | SIG-2, SIG-5, SIG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give the later authorized delivery operation a single-use invitation record tied to its exact approved recipient.

## Scope

One additive migration in supabase/migrations, rollback-only supabase/tests and docs/signing-guest-storage.md. Follow 0033 and 0034. Private storage only. No browser access, public RPCs, delivery or token generation. Store only the scoped keyed verifiers and strictly necessary control metadata. Exclude raw credentials, addresses, IP, event payloads and contents.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Constrain tenant, envelope, immutable review, exact recipient assignment, role, mode and purpose together. Require an attempt identifier only for sealed final confirmation. Distinguish it from signing and viewer access. Document the required live check against the pinned attempt and eligible signing stage before issuance or redemption.
- [ ] Validate the verifier encoding and uniqueness, version, trusted issuance and exclusive expiry. Constrain unconsumed, consumed, superseded and revoked state. Bind scope and verifier immutably. Test duplicate, cross-scope, stale and inconsistent timestamps and role combinations. Document under-lock redemption and replacement with invalidation of downstream challenges and sessions.
- [ ] Keep every table private with company_id, tenant-qualified foreign keys, RLS for all operations and explicit ACL revokes including service_role. Test CRUD denials against populated rollback-only synthetic fixtures for browser and worker roles, independent RLS denials with temporary grants for non-bypass roles, constant updates, unconditional deletes and positive owner controls. Isolate fixtures within the suite as in T21. Test blocked identity changes, forbidden state reversals and retention of consumed and revoked state. No destructive commands.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Follow journal storage with the exact T13 invitation scope.

- in_progress — Bind guest verifiers to the immutable assignment and precise T13 scope with irreversible transitions. Use isolated rollback-only fixtures.

- in_review — PR #426 at fe5cc07. Hosted run 52011761482 passed. Independent review assigned. Verify exact scope, expiry and retention including independent ACL and RLS probes.

- changes_requested — Round 1 on PR #426. An expired or consumed invitation may still have a live challenge or session.

- changes_requested — Fix 1 assigned at fe5cc07. Clarify the replacement contract. Invalidate every affected challenge and session atomically under lock regardless of parent invitation consumption or expiry.

- in_review — PR #426 at 2ded7e1. Hosted run 52015853589 passed. Independent review assigned. Check atomic replacement for every affected child credential including expired or consumed parents.

- in_review — APPROVE. Hosted run 52015853589 passed. Round 2 approved. Invitation verifiers bind one reviewed assignment and purpose. Replacement must invalidate active children even for expired or consumed invitations.

- done — PR #426 squash-merged at c84b853. Round 2 approved. Invitation verifiers bind one reviewed assignment and purpose. Replacement must invalidate active children even for expired or consumed invitations.
