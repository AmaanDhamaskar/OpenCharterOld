# M4-T141 Share the locked initial invitation eligibility check

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T141-signing-invitation-eligibility |
| Base | milestone/M4 |
| Depends on | T51, T56, T77, T87, T88, T95, T98, T124, T129, T132, T137 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Give claim preparation and the future T142 issuer one implementation of the database authority and stage checks. Reuse it without granting anyone a positive execution path.

## Scope

One new migration at 20261201005510 under supabase/migrations/, isolated SQL fixtures in supabase/tests/, the last migration selection for the T129 invitation race in scripts/db/agent_run_authority_race.sh and docs/signing-invitation-claims.md. Preserve all existing denials. No production grants, credential issuance, delivery, changes to historical migrations or other race suites.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Extract the common check from T129 through a forward migration. Use a private, volatile, security invoker helper with fixed search path, restricted ACLs and T87 failures. Require Read Committed. Bind the exact T124 generation-one intent to the T95 positive decision and journal, recheck the current T77 review and every applicable T56 contact, appointment, source and grant, and retain all T129 live account, assignment and first serial or parallel stage constraints. Expose only the minimum scoped eligibility facts needed by a later locked caller.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Use the helper from claim admission and preserve the exact ordering and freshness of lease and account checks, including at the end of a statement following a wait. Preserve the existing T129 claim denial and history behavior under temporary grants. Re-run the T129 race through the new migration. Exercise both directly authorized synthetic invocations and denied callers, wrong scopes, stale grants, changed stage, clock bounds and locks. Document what still has to be proved by the private execution lane and T142.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Share the checks across T129 and T142. Keep the race coverage current.

- in_progress — Extract the common T129 authority check at 05510. Exercise the updated lease race under the same locks.

- in_review — PR #529 at 1369f8d. Hosted run 52303374848 passed. Independent review assigned. Check T129 claim order, locked eligibility for T142, denials and the isolated expiry race through 05510.

- changes_requested — Round 1 on PR #529. The fixture already holds relation locks. Verify blocking on the exact rows in independent sessions.

- changes_requested — Fix 1 assigned at 1369f8d. Extend the directly related T129 test in scripts/db/signing_invitation_claim_race_cases.sh. Use fresh sessions, a live claim and deterministic blocking evidence. Preserve the existing expiry race.

- in_review — PR #529 at 6289df0. Hosted run 52310034821 passed. Independent review assigned. Fix 1. Verify exact membership, Auth account and assignment lock retention from independent sessions.

- in_review — APPROVE. Hosted run 52310034821 passed. Round 2 approved. Migration 05510 shares locked authority checks. Isolated sessions proved exact membership, Auth and assignment row retention.

- done — PR #529 squash-merged at b4cec1c. Round 2 approved. Migration 05510 shares locked authority checks. Isolated sessions proved exact membership, Auth and assignment row retention.
