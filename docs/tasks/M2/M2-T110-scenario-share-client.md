# M2-T110 Bind scenario share requests and decisions to exact committed receipts

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T110-scenario-share-client |
| Base | milestone/M2 |
| Depends on | T04, T43, T80, T88, T104, T106, T122 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T45 a server-only adapter for authenticated share management. The owner requests a share and a current admin must separately confirm the exact recipient, scenario and expiry before access.

## Scope

New apps/web/lib/equity/scenario-share management code, tests and docs/scenario-share-client.md. Use caller-scoped T43 and T106 RPCs and existing session helpers. No recipient open, service key, SQL, public actions, UI, network delivery or ledger mutation.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Strictly validate request, review, approval, revocation and recovery. Bind each action to an explicit confirmation of the relevant immutable metadata. Require the current verified workspace, user and exact grant throughout. Use the original bearer and retain microseconds and decimal revisions. Verify current admin review against the full displayed scope before approving. Validate successful outcomes separately through T106. Distinguish request, historical decision, current eligibility and unknown outcome without ever retrying a mutation automatically.
- [ ] Test exact bound decisions, stale and substituted inputs, wrong company or grants, ambiguous receipts, grant and session changes, failed audits, expired and revoked requests and rollback. Bound bytes and time. Support cancellation. No private contents, URLs containing personal data, redirects, caching or sensitive diagnostics. Document how T45 can obtain the exact recipient grant without widening membership access.
- [ ] Immediately before dispatch and metadata release, use T122 to verify the selected default company, caller and exact grant with required permission in one statement. Test a new lower company becoming the default during the final lookup while the original grant remains valid. Keep the T43 and T106 checks. Do not query memberships across companies from web code.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate T45 human confirmation UI from T43 secure calls and T106 outcome verification.

- in_progress — Assigned the server-only T43 management and T106 verification adapter. Keep recipient opening and UI separate.

- in_review — PR #191 at 61e0cc6. Hosted run 49493694719 passed. Fresh independent review assigned.

- changes_requested — Round 1 requires a final workspace and bearer check after the grant read and broader recovery tests.

- changes_requested — Fix 1 assigned. Detect session changes during the last grant read and verify recovery for both request and revocation without a retry.

- in_review — PR #191 at 0293a33. Hosted run 49496471821 passed. Round 2 assigned to confirm the final session check and read-only recovery of each action.

- changes_requested — Round 2 requires an exact grant and permission check at the final session boundary, including admin demotion during bearer verification.

- changes_requested — Fix 2 assigned. Enforce the terminal grant check without losing the round 1 session and recovery guarantees. Cover both race directions with tests.

- in_review — PR #191 at 23bd2ed. Hosted run 49499365330 passed. Round 3 assigned to verify the final session and grant checks and recovery without replay.

- changes_requested — Review 3. Orchestrator decision after reading the full diff — Separate session and grant reads leave a gap whichever runs last. Migration 00300 picks the lowest company UUID. A new lower membership can change the workspace without changing the old grant. Wait for T122 and use one tenant-scoped database snapshot for both conditions. Retain the original bearer and durable recovery checks.

- changes_requested — Revised task assigned at 23bd2ed. Use T122 for the final joint check of the verified default company and current grant. Preserve permission checks, exact timestamps and read-only recovery. Cover both dispatch and disclosure.

- in_review — PR #191 at 51560ee. Hosted run 49506197645 passed. Independent review 4 assigned to check T122 and all previous race cases.

- in_review — APPROVE. Hosted run 49506197645 passed. Round 4 verified T122 default workspace and grant checks before dispatch and disclosure, exact committed receipts and read-only recovery.

- done — PR #191 squash-merged at 47e2df1. Round 4 verified T122 default workspace and grant checks before dispatch and disclosure, exact committed receipts and read-only recovery.
