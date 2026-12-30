# M4-T216 Confirm the pending logout before expiring the guest cookies

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T216-signing-pending-exit-worker |
| Base | milestone/M4 |
| Depends on | T113, T120, T155, T166, T173, T184, T190, T205, T208, T215 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Finish the explicit guest exit from a pending flow using the exact admitted tab command and its SQL revocation.

## Scope

Private modules and synthetic tests under packages/signing/src/guest-browser/ and the existing private worker flow modules in packages/signing/src/, plus docs/signing-browser-requests.md. Follow T208. No public exports, listeners, real connections, migrations, new dependencies or production activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Consume one T166 pending logout. Select the stage only from its exact shape. Use T155 on the independent hint and fresh T215 locked projection. Verify the live tenant, family or purpose, current challenge where present, tab, logout command and clock after waits. Use a bounded private adapter for the original T113 transaction. No fallback to another stage, resend, secret recovery or Supabase Auth.
- [ ] Reuse the T208 response and lifetime rules. Expire only this flow's cookies after a confirmed original revocation. Keep unconfirmed outcomes generic with no cookie or authorization, and release browser and worker custody on every path. Preserve a generic T205 local exit even after reply loss.
- [ ] Test both pending stages and families using genuine synthetic proofs and T166 commands. Cover the rotated and expired-challenge paths, crossed stage and flow, changed projection, unauthenticated operation, revoked or stale source, deadline and cancellation, rollback, lost commit, replay and cookie scoping. Document the remaining isolated service checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Join the pending guest logout to the same confirmed-response rule as the verified flow.

- in_progress — Verify each admitted T166 pending logout with T155 on T215 locked state and require the original commit for flow cookie expiry.

- in_review — PR #615 at bb8bb46. Hosted run 52755065883 passed. Independent review assigned. Check both proof stages, exact T215 command shapes and original commit before cookie expiry. T221 uses the isolated adapter.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #615. Worker failures leave the final broker confirmation check untested.

- changes_requested — Fix 1 assigned at bb8bb46. Exercise well-formed replies without confirmation and with a different exchange’s confirmation. Verify fixed failure and no cookies.

- in_review — PR #615 at c0a13d5. Hosted run 52762917769 passed. Independent review assigned. Check omitted and crossed confirmations at the broker. Worker startup passed on retry.

- in_review — APPROVE. Round 2 on PR #615. Round 2 approved. Pending logout clears cookies only after the original committed revocation. Crossed or missing confirmation returns no cookies.

- done — PR #615 squash-merged at 4b9d414. Round 2 approved. Pending logout clears cookies only after the original committed revocation. Crossed or missing confirmation returns no cookies.
