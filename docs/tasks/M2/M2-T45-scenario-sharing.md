# M2-T45 Approve and revoke read-only scenario links

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T45-scenario-sharing |
| Base | milestone/M2 |
| Depends on | T43, T44, T106, T110, T118, T130, T136 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Support deliberate sharing with an authorized signed-in recipient and preserve a read-only snapshot.

## Scope

Scenario sharing, approval and recipient UI, server actions and tests, docs/scenario-security.md. No email send, public guest links or ledger writes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Require admin approval for the exact snapshot, recipient and expiry with a clear confirmation. Reauthorize on approval, read and revocation. Never rely only on possession of the URL. Scope output to the approved snapshot and enforce the read-only boundary on the server. Support expired, denied and revoked states without data leaks.
- [ ] Test separate owner, approver and recipient sessions, unauthorized forwarding, concurrent grant changes, revocation, same-title confusion, attempted edits and delivery-free copy of the link. Verify audit entries and unchanged ledger.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T43, T44.

- todo — Confirm all request and decision outcomes with T106 under current authorization. Keep unknown outcomes explicit. Only T43 can release the approved snapshot.

- todo — Use T110 for request management. Respect membership RLS. A recipient can supply their own exact grant details to the owner when no authorized directory lookup is available. A grant reference alone confers no access.

- todo — Use T118 for audited recipient reads and the exact saved ledger prefix. Validate the T40 contract and recompute on the server.

- todo — Recompute with T40 on the authorized T118 prefix. T130 can render a result after verifying recipient access. Keep the view read-only and links private.

- todo — Use T136 for the approved recipient route. T45 owns the owner, administrator and recipient-reference UI, approval, recovery, revocation and integrated three-session browser test.

- in_progress — Assigned T110 owner, approver and recipient workflows with T136 read-only view. Exercise three distinct sessions, fresh exact approval, revocation, receipt recovery and forwarding denial. Preserve T44 history handling.

- in_review — PR #235 at c04f9bd. Hosted run 49580115177 passed. Independent review assigned for three-session approval, forwarding denial, lost receipt recovery and permanent revocation.

- changes_requested — Review 1 requires a single expiry check for approval, copy and status and a fresh check before returning a link.

- changes_requested — Fix 1 assigned at c04f9bd on PR #235 with browser regressions for expired pending and approved shares.

- in_review — PR #235 at a33962b. Hosted run 49584182250 passed. Round 2 assigned after unified expiry checks and browser denial for an expired approval with the recipient grant still active.

- in_review — APPROVE. Hosted run 49584182250 passed. Verified read-only access for the correct same-title snapshot with 110 shares versus 170, expiry, revocation, denied forwarding and receipt recovery.

- done — PR #235 squash-merged at 9f0db6c. Verified read-only access for the correct same-title snapshot with 110 shares versus 170, expiry, revocation, denied forwarding and receipt recovery.
