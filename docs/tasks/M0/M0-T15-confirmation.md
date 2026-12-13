# M0-T15 Require verified invitation recipients

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T15-confirmation |
| Base | task/M0-T07-auth |
| Depends on | T07 authentication |
| Requirements | ROLE-1, ROLE-3, ADM-2 |
| Security-sensitive | yes |

## Goal

Membership invitation acceptance trusts Supabase's confirmed address. A default local GoTrue configuration automatically confirms arbitrary addresses. I checked the deployed local flag and the T07 migration's acceptance check. Configure explicit email confirmation wherever this project launches Supabase and explain the hosted prerequisite.

## Scope

Limit work to the app-local Supabase configuration, disposable browser setup and matching verification, tests and documentation. No edits to applied migrations, role policies, shell components, key handling or CI workflow files. Stack this PR on the T07 branch so the prerequisites can be tested before merging the feature.

## Acceptance criteria

- Both local and disposable Auth services require mailbox confirmation, verified on the running local service as well as in configuration. Verify the setting before browser fixture use, fail safely on incompatible settings, and never expose keys or links.
- Prove an unconfirmed account cannot redeem a membership invitation. Preserve password sign-in for confirmed users, PKCE email links for invitees, revocation and replay rejection. Use synthetic accounts in a disposable database and mailbox.
- Document the corresponding hosted configuration and what to do with development projects created with the old setting. Do not destroy or reset any existing database or mailbox.
- Run frozen install, lint, typecheck, unit, database and browser suites. Verify the production auth path with runtime-only settings.

## Log

- in_progress — Executor assigned on the authentication branch to require mailbox verification on both local Auth configurations and document hosted deployment.

- in_review — PR #15 on #10. Fresh reviewer assigned after the executor verified the confirmation gate and production and development invitation paths. The old scratch project failed the new guard as expected.

- in_review — APPROVE. The reviewer verified both Auth configurations, denied the old auto-confirming stack and passed all 30 browser tests plus four production checks. Hosted run 49028202274 passed.

- done — PR #15 squash-merged into the authentication branch. T07 must pass combined independent review before integration.
