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

On 2026-12-12 the replacement checkout pointed to AmaanDhamaskar/OpenCharterOld. Main is at b3cb6b4. Use the GitHub connector with expected-head checks for publication. Git over HTTPS and gh returned authentication errors. Local snapshot commit IDs differ from GitHub. Compare tree IDs.

PRs #1 through #16 have been merged into M0. The verified milestone tree at 1c57c84 is f57f2a3a72334506aa22d461613783025b7f9299. Initial clean-clone checks passed for both services, all five demo identities and 248 unit tests. The independent audit requested changes. See docs/reviews/M0.md. T17 owns company scoping, T18 owns navigation focus and T19 owns enrollment assurance. Complete each through independent review and repeat milestone verification before merging. The orchestrator's first clean browser run timed out waiting five seconds for the invitation status in two cases. Other test projects were running on the same two CPUs. Repeat the full suite with isolated scheduling after the audit fixes. The reviewer had passed both of those cases on the same application code. No live model spend.

The old local Supabase project named `stack` auto-confirms addresses and publishes ports on all interfaces. Use it only for rollback-only database checks. Never restart it or use it for sign-in. The replacement demo uses an isolated loopback project with alternate ports 54821, 54822, 54824 and 54825. Use pnpm db:start in its own checkout. Avoid CLI connection output and run type generation and browser checks sequentially for each checkout.

## Current state

| Field | Value |
| --- | --- |
| Current milestone | M0 Foundation (audit fixes) |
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
| [M0-T07](M0-T07-auth.md) | Authenticated invitation and membership flow | done | `task/M0-T07-auth` | 4 | PR #10 squash-merged after independent verification of the separately reviewed T15 fix. T16 will restrict local development ports. |
| [M0-T08](M0-T08-shell.md) | Application shell and scoped workspaces | done | `task/M0-T08-shell` | 2 | PR #9 squash-merged with T07. Hosted run 49029760560 passed, as did 40 local browser checks and 14 production browser scenarios. |
| [M0-T09](M0-T09-seed.md) | Fictional demo company and role fixtures | done | `task/M0-T09-seed` | 3 | PR #8 squash-merged after round 3 approval. All five demo roles verified against the integrated local app. T08 owns the separate browser fixture name collision. |
| [M0-T10](M0-T10-ci.md) | Continuous verification | done | `task/M0-T10-ci` | 1 | PR #6 squash-merged after hosted run 49024566266 passed all jobs. Keep the auth MIT-0 integration and inspect CI again on the combined milestone. |
| [M0-T11](M0-T11-test-connection.md) | Environment-only test database connection | done | `task/M0-T11-test-connection` | 1 | PR #11 squash-merged. Preserve this client and its 42 regressions when reconciling PR #5. |
| [M0-T12](M0-T12-drawer-focus.md) | Focus recovery across navigation breakpoints | done | `task/M0-T12-drawer-focus` | 1 | PR #12 squash-merged into the T06 UI branch after independent approval. Its final integration into M0 goes through PR #7. |
| [M0-T13](M0-T13-select-keyboard.md) | Reliable keyboard selection in the form controls suite | done | `task/M0-T13-select-keyboard` | 1 | PR #13 squash-merged. Rerun hosted CI with the keyboard focus assertions. |
| [M0-T14](M0-T14-toast-focus.md) | Keyboard focus through popover and toast dismissal | done | `task/M0-T14-toast-focus` | 1 | PR #14 squash-merged. The reviewed keyboard paths now wait for focus without sleeps or retries. |
| [M0-T15](M0-T15-confirmation.md) | Require verified invitation recipients | done | `task/M0-T15-confirmation` | 1 | PR #15 squash-merged into the authentication branch. T07 must pass combined independent review before integration. |
| [M0-T16](M0-T16-loopback.md) | Restrict development Supabase services to loopback | done | `task/M0-T16-loopback` | 2 | PR #16 squash-merged after round 2 approval. The local launcher protects all four published ports and retained volumes. |
| [M0-T17](M0-T17-session-company.md) | Scope session membership queries to one company | in_progress | `task/M0-T17-session-company` | 0 | Executor assigned to the first M0 audit finding. Separate session company discovery from all membership detail queries. Own the next migration. |
| [M0-T18](M0-T18-drawer-tab.md) | Preserve keyboard progress after compact drawer navigation | in_review | `task/M0-T18-drawer-tab` | 0 | PR #17. Fresh reviewer assigned after the executor reproduced the deferred focus issue and passed 20 repetitions each of the original and new tests. |
| [M0-T19](M0-T19-enrollment.md) | Verify credential ownership across invitation enrollment | in_progress | `task/M0-T19-enrollment` | 0 | Scope decision after inspecting the pinned provider. T19 owns the verified invitation PKCE flow and its lifecycle regression only. T20 owns the separate provider-wide first-confirmation guard, including ordinary signup. Both must pass before closing M0. |
| [M0-T20](M0-T20-first-confirmation.md) | Protect credential ownership at first email confirmation | todo | `task/M0-T20-first-confirmation` | 0 | The pinned provider's ordinary signup confirmation differs from its PKCE magic-link path. T19 verifies the application flow. T20 owns the provider-wide control after T17 releases the migration sequence. |

## Local verification environment

The full stack reached 44 GB during image pulls on Docker's vfs driver. The M0 probe uses a disposable local project named `stack` with database, auth, gateway, PostgREST and Mailpit selected. Use `OPENCHARTER_LOCAL_PROJECT_ID=stack` for the test runner on this machine. The cloud proxy caused the Auth container's internal health probe to return 403. Its direct loopback probe succeeded with wget proxying disabled. The scratch project uses disabled optional services, repeated exclusion flags and `--ignore-health-check`, followed by explicit HTTP and DB checks. Never print the CLI's connection summary. No remote database changes or live model evaluations have been made.

### Local authentication checks

The first integrated app sign-in walkthrough verified five fictional users and their exact sets of 10, 4, 5, 3 and 2 navigation links for admin, member, counsel, finance and advisor respectively. The local Supabase gateway recorded one-time verification query parameters in its default access log. Seven such requests were counted on this disposable stack. Do not share those logs. Access logging for the proxy was disabled in the running scratch container and a harmless probe confirmed the change. A repeat sign-in added no verification log entry. Recreating the gateway loses that change. T07 now checks the running gateway configuration with a synthetic probe and runs browser tests against a disposable database and mailbox. Do not run fixture-creating browser checks against the seeded development project.

The T06 drawer fix in #12 was reviewed separately and merged into #7. The T11 client in #11 was merged into M0 and retained in the #5 conflict resolution. The T15 launcher check rejects existing auto-confirming projects. Existing confirmation timestamps need separate verification before using a hosted project.

## Owner decisions (2026-12-01)

- Code and documentation use AGPL-3.0-or-later. The investor dataset uses CC BY 4.0. See decision 0001.
- Use a Google Workspace internal OAuth app by default. Document forwarding to an inbox as the fallback.
- Implement sealed envelopes behind a setting in M4. Defer to M9 only if needed to protect the M4 exit test, with the reason recorded here.

## Open questions for the owner

None.

## Model substitutions

The 2026-12-12 resume uses GPT-6.3 Astra as the orchestrator in place of GPT-6.2 Astra. Executors and reviewers use GPT-6.2 Sol at high and xhigh respectively.
