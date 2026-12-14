# M0-T16 Restrict development Supabase services to loopback

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T16-loopback |
| Base | milestone/M0 |
| Depends on | T07 including T15 |
| Requirements | ROLE-1, ADM-2, ADM-6 |
| Security-sensitive | yes |

## Goal

Protect one-time invitation and sign-in messages on developer machines. Docker on this host published the default local gateway, PostgreSQL, Mailpit UI and SMTP on all interfaces. The disposable browser launcher already selects a loopback network.

## Scope

May change scripts for local Supabase launch, their tests and local setup documentation. Preserve the existing browser isolation, migration, auth confirmation and gateway logging checks. No application changes, CI changes, new services, remote targets or changes to the data or lifecycle of other projects.

## Acceptance criteria

- A fresh pnpm db:start exposes the selected project's ports on loopback only. Verify all published bindings before reporting readiness. Running the command again is safe. Reject unsafe or unrelated existing resources with a clear diagnostic and recovery guidance.
- Test the negative guard with synthetic fixtures. Verify real local startup in an isolated checkout with alternate ports and preserve the existing development database and mailbox. Document any platform restrictions.
- Run frozen install, lint, typecheck, unit, database and browser suites. Never print CLI connection details, keys or links.

## Log

- todo — Wait for the reviewed T07 launcher. The default development network published the API, PostgreSQL and both mailbox ports on all interfaces. Browser projects already select a loopback network.

- in_progress — Executor assigned after T07. Verify loopback bindings, repeat startup and safe handling of existing development projects.

- in_review — PR #16 verifies loopback bindings and resource ownership. Fresh reviewer assigned after the executor checked initial startup, repeat launch and retained volume restart.

- changes_requested — Round 1. Require checkout ownership or explicit adoption for retained database volumes and stop only newly created containers after unsafe startup. First fix executor assigned.

- in_review — PR #16 at cf84af2. Fresh round 2 review assigned after checkout ownership, explicit legacy adoption, failed launch cleanup and concurrency tests.

- in_review — APPROVE. Reviewer verified all four bindings, checkout ownership, legacy adoption, restart, failed-start cleanup and preservation of existing resources. Hosted run 49032710454 passed.

- done — PR #16 squash-merged after round 2 approval. The local launcher protects all four published ports and retained volumes.
