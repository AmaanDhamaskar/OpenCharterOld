# Build status

Updated by the orchestrator at every state change. A new session reads this first.

Follow [the owner's autonomous build instructions](../agents/AUTONOMOUS.md) on every resume.

## Settings

| Setting | Value |
| --- | --- |
| autonomy | `autonomous` |
| owner-review milestones | M0, M3, M4 |
| max parallel executors | 4 |
| evaluation spend limit per milestone (USD) | 10 |
| local Supabase available | Yes for database tests. Docker 29.9.2, Supabase CLI 3.5.0, official Postgres 17.12.0.006. T03 migration and role suite passed on local Supabase; fixtures rolled back. Auth, REST and Mailpit each returned HTTP 200 through their local endpoints. |

## Resume checkpoint

On 2026-12-12 the replacement checkout pointed to AmaanDhamaskar/OpenCharterOld at b3cb6b4. The GitHub connector confirmed milestone/M0 at a0471e4, with the same history, task specifications and open PRs #5–#8. Git over HTTPS and gh returned authentication errors. Recovered the milestone and four PR diffs into isolated local worktrees via the GitHub connector, verifying blob hashes. Local snapshot commits differ from remote commits. Use the connector for publication with head checks. T07 and T08 had no pushed work, so their executors must recover from the task specifications. Replacement local Supabase passed database, Auth and Mailpit checks. Lumen Labs is seeded. The current scratch stack exposes SMTP on port 54325.

## Current state

| Field | Value |
| --- | --- |
| Current milestone | M0 Foundation (opened) |
| Milestone branch | `milestone/M0` |
| Last milestone review | none |

## Tasks

| Task | Title | State | Branch | Review rounds | Notes |
| --- | --- | --- | --- | --- | --- |
| [M0-T01](M0-T01-workspace.md) | Workspace toolchain and runnable web and worker | done | `task/M0-T01-workspace` | 2 | PR #4 squash-merged after round 2 approval. |
| [M0-T02](M0-T02-licences.md) | Distribute the accepted licence texts | done | `task/M0-T02-licences` | 1 | PR #1 squash-merged after publisher checks and integrated scaffold checks. |
| [M0-T03](M0-T03-tenancy.md) | Tenant tables, audited role policies and database role tests | changes_requested | `task/M0-T03-tenancy` | 3 | Two fix rounds exhausted. I reviewed the independent Python client and split it into T11. T03 retains the schema, role runner and deployment. Hold PR #5 for T11 integration and fresh verification. |
| [M0-T04](M0-T04-keys.md) | Company data key wrapping | done | `task/M0-T04-keys` | 1 | PR #2 squash-merged. Combined 86 unit tests passed after resolving generated lockfile. |
| [M0-T05](M0-T05-roles.md) | Role and workspace domain model | done | `task/M0-T05-roles` | 1 | PR #3 squash-merged after approval and frozen integration checks. |
| [M0-T06](M0-T06-ui.md) | Accessible foundation components | changes_requested | `task/M0-T06-ui` | 3 | Two fix rounds resolved the earlier findings. I checked the drawer and CSS. Resizing hides the focus target. Split that interaction into T12 on PR #7 and hold T06 until the combined diff is approved. |
| [M0-T07](M0-T07-auth.md) | Authenticated invitation and membership flow | in_review | `task/M0-T07-auth` | 0 | PR #10 at 7c50ba4. Both invitation and sign-in scenarios passed locally. Fresh reviewer assigned for access controls, audits and browser verification. Integrate the MIT-0 licence declaration with T10. |
| [M0-T08](M0-T08-shell.md) | Application shell and scoped workspaces | in_review | `task/M0-T08-shell` | 0 | PR #9 at 089f39a. Fresh review on the T03/T06/T07 integration with the generated lockfile. Nine workspace scenarios passed against a production build. |
| [M0-T09](M0-T09-seed.md) | Fictional demo company and role fixtures | in_review | `task/M0-T09-seed` | 3 | APPROVE round 3. All five seeded users reached exactly the expected navigation through local magic links. Local gateway query logging identified during T07 review, so suspend further magic-link runs pending isolation. T08 fixtures need a distinct company name. |
| [M0-T10](M0-T10-ci.md) | Continuous verification | in_review | `task/M0-T10-ci` | 1 | APPROVE. Hosted run 46888131914 passed install, licence, lint, typecheck, unit, investor and secrets. Supabase startup succeeded. DB step awaits T03 runner on base. |
| [M0-T11](M0-T11-test-connection.md) | Environment-only test database connection | in_review | `task/M0-T11-test-connection` | 0 | PR #11 at 752f00f. Fresh security reviewer assigned after 42 focused tests and disposable local TLS verification. |
| [M0-T12](M0-T12-drawer-focus.md) | Focus recovery across navigation breakpoints | in_review | `task/M0-T12-drawer-focus` | 0 | PR #12 at e6b97d0 targets the UI branch. Independent review assigned for focus recovery and regression coverage. |

## Local verification environment

The full stack reached 44 GB during image pulls on Docker's vfs driver. The M0 probe uses a disposable local project named `stack` with database, auth, gateway, PostgREST and Mailpit selected. Use `OPENCHARTER_LOCAL_PROJECT_ID=stack` for the test runner on this machine. The cloud proxy caused the Auth container's internal health probe to return 403. Its direct loopback probe succeeded with wget proxying disabled. The scratch project uses disabled optional services, repeated exclusion flags and `--ignore-health-check`, followed by explicit HTTP and DB checks. Never print the CLI's connection summary. No remote database changes or live model evaluations have been made.

## Owner decisions (2026-12-01)

- Code and documentation use AGPL-3.0-or-later. The investor dataset uses CC BY 4.0. See decision 0001.
- Use a Google Workspace internal OAuth app by default. Document forwarding to an inbox as the fallback.
- Implement sealed envelopes behind a setting in M4. Defer to M9 only if needed to protect the M4 exit test, with the reason recorded here.

## Open questions for the owner

None.

## Model substitutions

The 2026-12-12 resume uses GPT-6.3 Astra as the orchestrator in place of GPT-6.2 Astra. Executors and reviewers use GPT-6.2 Sol at high and xhigh respectively.
