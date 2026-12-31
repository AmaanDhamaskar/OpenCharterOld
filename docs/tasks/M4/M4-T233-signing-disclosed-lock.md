# M4-T233 Lock the disclosed guest command and resolve exact document scope

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T233-signing-disclosed-lock |
| Base | milestone/M4 |
| Depends on | T71, T77, T79, T87, T88, T189, T206, T224, T229, T230 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Re-resolve one disclosed command under current locks and give the credential worker exactly the facts it needs for T229 and the later accepting transaction.

## Scope

One additive private invoker migration 20261201005740 in supabase/migrations/, isolated tests under supabase/tests/ and scripts/db/ and docs/signing-disclosed-lock.md. Reuse T206 and T224. No changes to applied migrations, committed effects, production grants, new tables, browser or service exposure, or protected frame transfer.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Recheck the T206 verified session and live authority after waits. Require the exact committed T224 disclosure on that flow and session. Reject a still tentative receipt, ambiguous or missing history, mismatched company, decision, review, assignment, grant, expiry, mode, authority deadline, key or purpose. Do not extend any lifetime.
- [ ] Project the exact committed T229 receipt and live proof context with full UTC time, operation, selected review and current journal checkpoint. Accept only T230 commands and their exact argument shapes. Map document ordinals in reviewed order filtered to the assignment. Resolve the exact version, slot, access and T71 rendition binding, without bytes. Preview-only never qualifies for download. Restrict consent to an eligible signer, versioned explicit acceptance and the complete ordered assigned set. Keep raw credentials, proofs and private content out of SQL.
- [ ] Test the real committed disclosure and a separate flow, filtered and reordered grants, role and command separation, missing or tentative audit, revocation, peer contention, deadline equality and stale checks after waiting on locks. Use fixed T87 denials. Document subsequent independent proof checks, full T79 and T231 verification, T88 preparation and separate committed receipt requirements.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Serialize the exact document or consent selection with logout and current authority.

- in_progress — Lock a T230 selection against the committed T224 notice and current authority in 05740. Use the committed T79-valid signer and viewer fixtures.

- in_review — PR #633 at d80307c. Hosted run 52857359743 passed. Independent review assigned. Check T224 session scope and T230 command selection under fresh locks with T229 proofs and real isolated contention.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #633. The deadline test can miss equality. The committed signature guard lacks a consent denial case.

- changes_requested — Fix 1 assigned at d80307c. Exercise the production time comparison deterministically and check consent denial for an already signed assignment with real committed history.

- in_review — PR #633 at 42842c8. Hosted run 52864160054 passed. Independent review assigned. Check the fixed clock and committed signature regression cases alongside the disclosed command lock.

- in_review — APPROVE. Round 2 on PR #633. Round 2 approved. Exact deadline and post-signature consent denials passed. The invitation step passed on retry.

- done — PR #633 squash-merged at b2dd0a6. Round 2 approved. Exact deadline and post-signature consent denials passed. The invitation step passed on retry.
