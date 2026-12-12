# M0-T20 Protect credential ownership at first email confirmation

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T20-first-confirmation |
| Base | milestone/M0 |
| Depends on | T17 migration and T19 enrollment checks |
| Requirements | ROLE-1, ROLE-3, ADM-2 |
| Security-sensitive | yes |

## Goal

Finish M0 security audit finding 2 for first confirmations outside OpenCharter's invitation PKCE path. The provider's ordinary signup confirmation can keep a password configured before mailbox verification. The signed-in email alone does not prove who chose that password. Preserve self-service invitation enrollment and confirmed password accounts.

## Scope

Own the next new migration after T17, its database tests, narrowly related enrollment guard, disposable auth tests and docs/decisions/0006-membership-invitations.md. Do not edit applied migrations. No manual provisioning dependency, changes to established user credentials, bulk account changes, destructive operations, unscoped service credentials, Supabase schema forks, or weakening existing policies. Test only with synthetic local records in disposable projects.

## Acceptance criteria

- Establish a supported, fail-closed, deployable first-confirmation policy for this dedicated Supabase project. An unverified password cannot survive mailbox confirmation and confer company access. Enforce it outside the UI, including ordinary signup confirmation, and document the supported provider assumptions. Avoid storing or logging any credential. If relying on a database trigger, restrict it to the exact transition, give it least privilege, lock down execution and the search path, and verify real local migrations against the pinned provider.
- Leave users who were already confirmed intact. Retain confirmed password sign-in and the existing self-contained invitation PKCE flow. Cover normal enrollment and confirmation, rejection of credentials chosen before confirmation, password establishment after verification, and tenant denials. Provide deterministic regressions on disposable identities and test migration ordering.
- Explain the boundary for existing deployments and never auto-adopt or alter historical accounts. Run frozen install, lint, typecheck, unit, isolated database and browser checks. Keep links and Auth values out of all output.

## Log

- todo — The pinned provider's ordinary signup confirmation differs from its PKCE magic-link path. T19 verifies the application flow. T20 owns the provider-wide control after T17 releases the migration sequence.

- in_progress — Executor assigned after T17 and T19. Own the new migration and first-confirmation controls for enrollment paths outside the invitation flow.

- in_review — PR #20. Fresh reviewer assigned to verify the first-confirmation migration, existing identity preservation, and local Auth behavior after all 43 browser checks and 16 production checks passed.

- in_review — Hosted run 49037483242 stopped on the synthetic gateway logging check after 254 units, RLS and smoke tests passed. Rerunning the failed job once with the guard intact. Independent verification continues.

- in_review — APPROVE. The independent reviewer passed the upgrade, 43 development browser checks and 16 production checks. Hosted run 49037483242 passed on the second attempt.

- done — PR #20 squash-merged. First confirmation now clears the pre-verification password. Check the deployed Auth version and existing identities before admitting users.
