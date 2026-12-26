# M4-T32 Match signing event bytes and digests in PostgreSQL

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T32-event-canonical-sql |
| Base | milestone/M4 |
| Depends on | T06, T22 |
| Requirements | SIG-7, SIG-9, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Make PostgreSQL and the independent T06 verifier agree on the exact bytes for every journal entry.

## Scope

One additive migration in supabase/migrations with only private canonical encoding and digest helpers. Rollback-only supabase/tests and docs/signing-journal.md. Follow ADR 0030 exactly. No new tables, journal appends, business operations or RPCs.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use typed inputs and bounded validation. Match the closed event and principal vocabulary, trusted UTC millisecond precision, exact version and field order, UUIDs, integer bounds and 32-byte commitments in decision 0030. Reject null, invalid or noncanonical inputs. Use the database SHA-256 primitive over the entire UTF-8 canonical event. Keep diagnostic failures generic.
- [ ] Set a safe search path and restrict execute privileges including the shared worker. Exercise denials for untrusted callers and positive owner controls in isolation. Accept no private contact or content fields.
- [ ] Test exact bytes and digests for both published vectors across time zone, date style and bytea output settings. Include calendar boundaries, altered fields and unknown event kinds. State where typed storage constraints end and live authority, principal, sequencing and trusted time checks begin.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Extract SQL encoding and vectors from the larger journal migration.

- in_progress — Match decision 0030 with private SQL helpers and portable vector tests. Retain explicit grants and isolated rollback fixtures. No event tables yet.

- in_review — PR #421 at 3d3ef5e. Hosted run 52000097387 passed. Independent review assigned. Verify byte parity with both fixtures under nondefault settings, input bounds, and private execution controls.

- in_review — APPROVE. Hosted run 52000097387 passed. Round 1 approved. PostgreSQL and TypeScript agree on both published vectors. Use these functions for private journal appends.

- done — PR #421 squash-merged at 8540246. Round 1 approved. PostgreSQL and TypeScript agree on both published vectors. Use these functions for private journal appends.
