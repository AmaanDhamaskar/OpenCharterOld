# M4-T183 Resolve the original committed code entry under current authority

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T183-signing-code-entry-locks |
| Base | milestone/M4 |
| Depends on | T35, T42, T87, T88, T120, T141, T155, T161, T162, T163, T174, T175, T176, T179 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Supply the authenticated credential worker with the T155 binding, challenge and retained redemption context for one committed initial code. Keep current code eligibility separate from mail delivery and from expired issuance windows.

## Scope

Migration 20261201005640 under supabase/migrations/, tests in supabase/tests/ and scripts/db/, and docs/signing-code-entry.md. Private invoker reads and locks only. No new tables, grants, proof rotation, code comparison, effects or browser response.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide a narrow metadata hint by configured company, exact origin, key generation and flow. Reconstruct the initial T155 binding, command generation two and retained redemption context from T162 and exact parents. Include only necessary private verifier and correlation fields. Never expose the challenge comparison verifier on this hint. Require prior committed T161 issuance. Selector and correlation alone authorize nothing.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Resolve and recheck the T88 chain including exact active workload and credential generations, approved scope, sign or view purpose, null attempt, invitation, challenge and assigned flow. Match the staleable hint to independently pinned values, in fresh statements after waits. Check eligibility at exclusive database time. Require a consumed and valid invitation, eligible code work, live review and flow. Distinguish a live challenge for verification, a live retained redemption source for continuation, and a current but expired or exhausted challenge for logout or resend. Do not require the short T176 code custody deadline to stay live for code entry. Never grant guest session authority.
- [ ] Check actual T163 committed signer and viewer fixtures, same transaction rejection, stale hints, expired original invitation versus independent code expiry, supersession, wrong tenant, changed grants during waits and the absence of any meter charge, mail or state change. Prove T87 fixed diagnostics, access revocations and closed result shapes. Document the need for fresh proof verification, T79, T117, release, source and stage checks before later operations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Resolve the assigned flow for proof verification under the original issuance and current authority.

- in_progress — Migration 05640 resolves and locks the committed code entry before continuation or verification.

- in_review — PR #584 at edd7e9f. Hosted run 52588409991 passed. Independent review assigned. Check committed issuance, independent deadlines and exact grant retention under contention.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #584. Missing independent code expiry case for all four commands.

- changes_requested — Fix 1 assigned at edd7e9f. Prove expiry denies verification and continuation while resend and logout still resolve without effects.

- in_review — PR #584 at 9141998. Hosted run 52596364836 passed. Independent review assigned. Round 2 includes independent expiry of the code under live invitation and flow deadlines.

- in_review — APPROVE. Round 2 on PR #584. Round 2 approved. Verify and continue require a live challenge. Logout and resend can resolve an expired challenge under live authority.

- done — PR #584 squash-merged at 9264fbd. Round 2 approved. Verify and continue require a live challenge. Logout and resend can resolve an expired challenge under live authority.
