# M4-T36 Bind guest sessions to a successful challenge

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T36-guest-session-storage |
| Base | milestone/M4 |
| Depends on | T35 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Record one short-lived verified guest session per successful challenge for later scoped access checks.

## Scope

One additive migration in supabase/migrations, rollback-only supabase/tests and docs/signing-guest-storage.md. Follow 0033 and 0034. Private storage only. No browser access, public RPCs, delivery or token generation. Store only the scoped keyed verifiers and strictly necessary control metadata. Exclude raw credentials, addresses, IP, event payloads and contents.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use a public opaque lookup ID scoped by company plus an independent keyed verifier. Bind to the one exact successful challenge and immutable recipient and purpose scope. Cap lifetime at fifteen minutes and enforce valid trusted issuance and expiry ordering, uniqueness and irreversible revocation. Keep session material separate from workspace authentication.
- [ ] Test wrong tenant, missing or unverified challenge, reused challenge, oversized lifetime and stale or revoked states. Explain the atomic challenge-consumption and session-creation contract, current authorization, cookie and CSRF handling and why session replacement requires fresh verification. Ensure storage cannot authorize access by itself.
- [ ] Keep every table private with company_id, tenant-qualified foreign keys, RLS for all operations and explicit ACL revokes including service_role. Test CRUD denials against populated rollback-only synthetic fixtures for browser and worker roles, independent RLS denials with temporary grants for non-bypass roles, constant updates, unconditional deletes and positive owner controls. Isolate fixtures within the suite as in T21. Test blocked identity changes, forbidden state reversals and retention of consumed and revoked state. No destructive commands.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Complete private guest credential storage before implementing authority-checked access.

- in_progress — Bind a single verified session to each successful challenge and exact invitation scope. Verify parent eligibility and irreversible revocation with isolated rollback tests.

- in_review — PR #432 at 2a34be9. Hosted run 52024720069 passed. Independent review assigned. Verify successful challenge binding, irreversible expiry and revocation controls, ACLs and RLS.

- in_review — APPROVE. Hosted run 52024720069 passed. Round 1 approved. Sessions require a successful challenge, stay within fifteen minutes and cannot be reissued from the same challenge.

- done — PR #432 squash-merged at 0d64cda. Round 1 approved. Sessions require a successful challenge, stay within fifteen minutes and cannot be reissued from the same challenge.
