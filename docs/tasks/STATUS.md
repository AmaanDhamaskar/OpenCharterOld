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
| local Supabase available | Docker 29.9.2 responds; local Supabase startup probe in progress |

## Current state

| Field | Value |
| --- | --- |
| Current milestone | M0 Foundation (opened) |
| Milestone branch | `milestone/M0` |
| Last milestone review | none |

## Tasks

| Task | Title | State | Branch | Review rounds | Notes |
| --- | --- | --- | --- | --- | --- |
| [M0-T01](M0-T01-workspace.md) | Workspace toolchain and runnable web and worker | in_review | `task/M0-T01-workspace` | 0 | PR opened. Bootstrap checks, browser smoke and fresh install passed at executor. |
| [M0-T02](M0-T02-licences.md) | Distribute the accepted licence texts | in_review | `task/M0-T02-licences` | 1 | APPROVE, PR #1. Integrated checks passed on T01 8cfd14f; merge after scaffold. |
| [M0-T03](M0-T03-tenancy.md) | Tenant tables, audited role policies and database role tests | in_progress | `task/M0-T03-tenancy` | 0 | Executor dispatched |
| [M0-T04](M0-T04-keys.md) | Company data key wrapping | in_review | `task/M0-T04-keys` | 0 | PR opened. Review includes generated lock importer after T01. |
| [M0-T05](M0-T05-roles.md) | Role and workspace domain model | in_review | `task/M0-T05-roles` | 0 | PR opened. Review includes frozen lockfile after T01. |
| [M0-T06](M0-T06-ui.md) | Accessible foundation components | in_progress | `task/M0-T06-ui` | 0 | Executor dispatched on independent UI package; T01 needed for integration. |
| [M0-T07](M0-T07-auth.md) | Authenticated invitation and membership flow | todo | `task/M0-T07-auth` | 0 | Depends on T01, T03, T05 |
| [M0-T08](M0-T08-shell.md) | Application shell and scoped workspaces | todo | `task/M0-T08-shell` | 0 | Depends on T01, T05, T06, T07 |
| [M0-T09](M0-T09-seed.md) | Fictional demo company and role fixtures | todo | `task/M0-T09-seed` | 0 | Depends on T03, T07 |
| [M0-T10](M0-T10-ci.md) | Continuous verification | in_progress | `task/M0-T10-ci` | 0 | Executor can implement workflow against committed T01, T02 and T03 contracts. |

## Owner decisions (2026-12-01)

- Code and documentation use AGPL-3.0-or-later. The investor dataset uses CC BY 4.0. See decision 0001.
- Use a Google Workspace internal OAuth app by default. Document forwarding to an inbox as the fallback.
- Implement sealed envelopes behind a setting in M4. Defer to M9 only if needed to protect the M4 exit test, with the reason recorded here.

## Open questions for the owner

None.

## Model substitutions

None.
