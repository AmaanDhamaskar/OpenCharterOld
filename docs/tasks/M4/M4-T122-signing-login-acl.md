# M4-T122 Check effective signing login privileges against an explicit command set

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T122-signing-login-acl |
| Base | milestone/M4 |
| Depends on | T87, T88, T102, T109 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-6, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Give the private installer a repeatable fail-closed check for each of the five command logins. Detect the incompatible defaults identified by T102 before activation.

## Scope

Read-only PostgreSQL 17 installer checks under scripts/db/signing/, rollback-only synthetic qualification through the network-free T102 branch of scripts/db/agent_run_authority_race.sh and docs/signing-login-privileges.md. No production grants or role installation, migration changes, workflow edits, live services or new dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Apply the installer allowlist to all effective direct and PUBLIC routine, table-like relation, sequence and column ACLs in all schemas independently of schema USAGE. Retain the existing narrowly documented catalog baseline and lane command exceptions. Reject any unapproved object rights without attempting to exercise them.
- [ ] Use only synthetic isolated rollback fixtures for direct and PUBLIC grants outside the selected schema, including sequence USAGE, UPDATE and SELECT, relation and column permissions. Preserve all earlier controls. Document any additional platform prerequisites. Keep incompatible deployments disabled and make no live ACL changes.
- [ ] Use a trusted explicit manifest of login, private schema and exact allowed command signatures. Reject missing identities, overload confusion, unintended command use, role or database powers, memberships or role assumption, object ownership and grant options. Check effective schema and routine access, relations including sequences, individual column grants, database CREATE and TEMP and other T102/T109 restrictions. Include PUBLIC rights and define the exact treatment of built-in catalog and extension surfaces. A zero-command baseline must be testable before adding any commands.
- [ ] Use the existing network-free disposable PostgreSQL proof to exercise five independent synthetic lanes with valid scoped permissions and then effective permission drift. Include a wrong-lane command, newly callable routine, implicit defaults, column-only rights, inherited access, public temporary objects privilege and schema creation. Keep the qualification rollback-only and isolated. Require deterministic success or failure without revealing ACL or role data in routine diagnostics.
- [ ] Document who runs the gate and when it must be repeated. Separate checks for the login from later command owners, default ACLs, role provisioning, server diagnostics, platform compatibility and end-to-end deployment checks. Do not alter a shared database or weaken any T102 proof.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify the login inventory on isolated PostgreSQL before installing any commands.

- in_progress — Check the effective privileges of the five T88 logins on the T102 isolated PostgreSQL cluster. No grants to deployed roles.

- in_review — PR #521 at 75a7041. Hosted run 52273105326 passed. Independent review assigned. Check T88 installer requirements, zero-command and scoped profiles, 40 rollback-only drift cases and fixed diagnostics.

- changes_requested — Round 1 on PR #521. Apply the installer checks to pg_catalog regardless of schema USAGE and add rollback-only coverage.

- changes_requested — Fix 1 assigned at 75a7041. Fix 1. Require unconditional pg_catalog ACL checks and verify client manifest handling with synthetic inputs and fixed messages.

- in_review — PR #521 at 903e820. Hosted run 52279146136 passed. Independent review assigned. Fix 1. Check the three new catalog controls and wrapper smoke test.

- changes_requested — Round 2 on PR #521. Require the explicit signing routine allowlist regardless of schema USAGE, including indirect cast implementations.

- changes_requested — Fix 2 assigned at 903e820. Fix 2. Check routine EXECUTE independently across all schemas, with explicit documented baseline exceptions. Use inert rollback-only ACL fixtures. Document platform implications without changing production rights.

- in_review — PR #521 at 49e74d7. Hosted run 52284929317 passed. Independent review assigned. Fix 2. All-schema EXECUTE inventory with 45 isolated regression cases. Verify installer constraints.

- changes_requested — Round 3 on PR #521. The schema USAGE condition still excludes some PUBLIC sequence rights.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I reviewed the diff and confirmed that object-access still filters PUBLIC relation privileges by schema visibility. This conflicts with the execution-only contract. Reassign PR #521 at 49e74d7 for a uniform object inventory and fresh review.

- in_review — PR #521 at 3d02422. Hosted run 52290957670 passed. Independent review assigned. Rewritten installer. All 52 isolated cases passed. Verify a consistent allowlist across schemas.

- changes_requested — Round 4 on PR #521. The relation-kind filters omit TOAST ACLs from the universal inventory.

- changes_requested — Rewritten task fix 1 assigned at 3d02422. Inspect every non-null relation and column ACL without a relkind filter. Test TOAST permission metadata only on the synthetic table in the disposable rollback fixture.

- in_review — PR #521 at 8fb550d. Hosted run 52296868991 passed. Independent review assigned. Rewritten scope, fix 1. Recheck all relation and column ACLs including TOAST. PDFBox download retry passed.

- in_review — APPROVE. Hosted run 52296868991 passed. Round 5 approved. Verify every login against the trusted command manifest, including all relation kinds. The isolated proof passed all 56 drift cases. No deployed grants.

- done — PR #521 squash-merged at 32dcc1d. Round 5 approved. Verify every login against the trusted command manifest, including all relation kinds. The isolated proof passed all 56 drift cases. No deployed grants.
