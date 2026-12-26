# M4-T35 Constrain single-use challenge verifiers and attempt counts

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T35-challenge-storage |
| Base | milestone/M4 |
| Depends on | T34 |
| Requirements | SIG-2, SIG-5, SIG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Store the challenge created by the guest’s explicit request for a code against one exact invitation.

## Scope

One additive migration in supabase/migrations, rollback-only supabase/tests and docs/signing-guest-storage.md. Follow 0033 and 0034. Private storage only. No browser access, public RPCs, delivery or token generation. Store only the scoped keyed verifiers and strictly necessary control metadata. Exclude raw credentials, addresses, IP, event payloads and contents.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind each challenge and keyed verifier to the exact invitation and its immutable scope through tenant-qualified references. Bound code lifetime to ten minutes and count up to five failed attempts. Prevent multiple simultaneously active challenges for one invitation. Give a replacement its own identity. Prevent state or count reversal.
- [ ] Test independent tenant controls, mismatched invitation and challenge, malformed verifier, invalid lifetimes and impossible state transitions. Document how the later transaction atomically redeems the invitation, rechecks current authority, counts failed attempts, consumes a successful challenge and applies limits across resends and replacement invitations.
- [ ] Keep every table private with company_id, tenant-qualified foreign keys, RLS for all operations and explicit ACL revokes including service_role. Test CRUD denials against populated rollback-only synthetic fixtures for browser and worker roles, independent RLS denials with temporary grants for non-bypass roles, constant updates, unconditional deletes and positive owner controls. Isolate fixtures within the suite as in T21. Test blocked identity changes, forbidden state reversals and retention of consumed and revoked state. No destructive commands.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Follow invitation storage with bounded, single-use verification challenges.

- in_progress — Bind challenge verifiers to T34 invitations, enforce the ten-minute and five-failure limits and document cross-replacement controls.

- in_review — PR #430 at 3e67c7d. Hosted run 52020478556 passed. Independent review assigned. Check counter transitions, single use, parent and resend rules, independent role and policy tests.

- in_review — APPROVE. Hosted run 52020478556 passed. Round 1 approved. One open challenge per invitation, ten-minute expiry and five failed attempts. Cross-invitation limits require the authorized service.

- done — PR #430 squash-merged at d8ae11b. Round 1 approved. One open challenge per invitation, ten-minute expiry and five failed attempts. Cross-invitation limits require the authorized service.
