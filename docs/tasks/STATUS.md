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

On 2026-12-12 the replacement checkout pointed to AmaanDhamaskar/OpenCharterOld at b3cb6b4. The GitHub connector confirmed milestone/M0 at a0471e4, with the same history, task specifications and open PRs #5–#8. Git over HTTPS and gh returned authentication errors. Recovered the milestone and four PR diffs into isolated local worktrees via the GitHub connector, verifying blob hashes. Local snapshot commits differ from remote commits. Use the connector for publication with head checks. T07 and T08 were rebuilt and published as #10 and #9. Their first fixes are in separate local worktrees. Replacement local Supabase passed database, Auth and Mailpit checks. Lumen Labs is seeded. The current scratch stack exposes SMTP on port 54325. It contains both the T03 and T07 migrations. Use both when checking against its migration history. Never print Supabase connection summaries.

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
| [M0-T03](M0-T03-tenancy.md) | Tenant tables, audited role policies and database role tests | done | `task/M0-T03-tenancy` | 4 | PR #5 squash-merged with the reviewed T11 client preserved. Four rounds include the split and final verification. |
| [M0-T04](M0-T04-keys.md) | Company data key wrapping | done | `task/M0-T04-keys` | 1 | PR #2 squash-merged. Combined 86 unit tests passed after resolving generated lockfile. |
| [M0-T05](M0-T05-roles.md) | Role and workspace domain model | done | `task/M0-T05-roles` | 1 | PR #3 squash-merged after approval and frozen integration checks. |
| [M0-T06](M0-T06-ui.md) | Accessible foundation components | done | `task/M0-T06-ui` | 4 | PR #7 squash-merged with the separately approved T12 drawer fix. T08 owns integration into the application. |
| [M0-T07](M0-T07-auth.md) | Authenticated invitation and membership flow | changes_requested | `task/M0-T07-auth` | 3 | Two fixes exhausted. I verified that Auth automatically confirms addresses and the RPC trusts that timestamp. Split mailbox verification into T15 on PR #10. Require independent approval on T15 and the combined T07 before merge. |
| [M0-T08](M0-T08-shell.md) | Application shell and scoped workspaces | in_review | `task/M0-T08-shell` | 2 | APPROVE. Twelve browser checks passed and first-time seeding succeeded after the suite. Hold PR #9 for T07, combined manifest and frozen lockfile checks. |
| [M0-T09](M0-T09-seed.md) | Fictional demo company and role fixtures | done | `task/M0-T09-seed` | 3 | PR #8 squash-merged after round 3 approval. All five demo roles verified against the integrated local app. T08 owns the separate browser fixture name collision. |
| [M0-T10](M0-T10-ci.md) | Continuous verification | done | `task/M0-T10-ci` | 1 | PR #6 squash-merged after hosted run 49024566266 passed all jobs. Keep the auth MIT-0 integration and inspect CI again on the combined milestone. |
| [M0-T11](M0-T11-test-connection.md) | Environment-only test database connection | done | `task/M0-T11-test-connection` | 1 | PR #11 squash-merged. Preserve this client and its 42 regressions when reconciling PR #5. |
| [M0-T12](M0-T12-drawer-focus.md) | Focus recovery across navigation breakpoints | done | `task/M0-T12-drawer-focus` | 1 | PR #12 squash-merged into the T06 UI branch after independent approval. Its final integration into M0 goes through PR #7. |
| [M0-T13](M0-T13-select-keyboard.md) | Reliable keyboard selection in the form controls suite | done | `task/M0-T13-select-keyboard` | 1 | PR #13 squash-merged. Rerun hosted CI with the keyboard focus assertions. |
| [M0-T14](M0-T14-toast-focus.md) | Keyboard focus through popover and toast dismissal | done | `task/M0-T14-toast-focus` | 1 | PR #14 squash-merged. The reviewed keyboard paths now wait for focus without sleeps or retries. |
| [M0-T15](M0-T15-confirmation.md) | Require verified invitation recipients | in_review | `task/M0-T15-confirmation` | 0 | PR #15 on #10. Fresh reviewer assigned after the executor verified the confirmation gate and production and development invitation paths. The old scratch project failed the new guard as expected. |
| [M0-T16](M0-T16-loopback.md) | Restrict development Supabase services to loopback | todo | `task/M0-T16-loopback` | 0 | Wait for the reviewed T07 launcher. The default development network published the API, PostgreSQL and both mailbox ports on all interfaces. Browser projects already select a loopback network. |

## Local verification environment

The full stack reached 44 GB during image pulls on Docker's vfs driver. The M0 probe uses a disposable local project named `stack` with database, auth, gateway, PostgREST and Mailpit selected. Use `OPENCHARTER_LOCAL_PROJECT_ID=stack` for the test runner on this machine. The cloud proxy caused the Auth container's internal health probe to return 403. Its direct loopback probe succeeded with wget proxying disabled. The scratch project uses disabled optional services, repeated exclusion flags and `--ignore-health-check`, followed by explicit HTTP and DB checks. Never print the CLI's connection summary. No remote database changes or live model evaluations have been made.

### Local authentication checks

The first integrated app sign-in walkthrough verified five fictional users and their exact sets of 10, 4, 5, 3 and 2 navigation links for admin, member, counsel, finance and advisor respectively. The local Supabase gateway recorded one-time verification query parameters in its default access log. Seven such requests were counted on this disposable stack. Do not share those logs. Access logging for the proxy was disabled in the running scratch container and a harmless probe confirmed the change. A repeat sign-in added no verification log entry. Recreating the gateway loses that change. T07 must provide a reproducible safeguard and a disposable browser-test database and mailbox. Do not run fixture-creating browser checks against the seeded development project.

The T06 drawer fix in #12 was reviewed separately and merged into #7. The T11 client in #11 was merged into M0 and retained in the #5 conflict resolution. Across the integrated branches, lint, type checks, 221 unit tests, database tests and the rollback-only seed check passed. Additional fixes and a clean milestone run are still required. No live model spend.

## Owner decisions (2026-12-01)

- Code and documentation use AGPL-3.0-or-later. The investor dataset uses CC BY 4.0. See decision 0001.
- Use a Google Workspace internal OAuth app by default. Document forwarding to an inbox as the fallback.
- Implement sealed envelopes behind a setting in M4. Defer to M9 only if needed to protect the M4 exit test, with the reason recorded here.

## Open questions for the owner

None.

## Model substitutions

The 2026-12-12 resume uses GPT-6.3 Astra as the orchestrator in place of GPT-6.2 Astra. Executors and reviewers use GPT-6.2 Sol at high and xhigh respectively.
