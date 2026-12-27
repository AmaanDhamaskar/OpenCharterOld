# OpenCharter

Open-source, AI-native legal and corporate governance workspace for startups.

**Pre-alpha.** The foundation includes a web app, worker, shared packages and a fictional demo.
See the [build status](docs/tasks/STATUS.md) for verified work and the [roadmap](docs/ROADMAP.md)
for planned features.

## What it is

OpenCharter is one self-hosted application that a startup runs on its own server, with its own
Supabase project and its own model key (any provider).

- **One company record.** Documents, cap table, approvals and obligations in one place, each linked to
  the signed document that created it.
- **Bring your own operators.** Invite team members, counsel, CPAs and advisors into paired workspaces
  with scoped access.
- **Equity in an open format.** The cap table is stored in the
  [Open Cap Format](https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF), with a read-only
  mirror for companies already on Carta and an AI-assisted funding scenario simulator.
- **Legal, compliance and governance workspaces.** Matters, review queues, consents, minutes, a minute
  book, an obligation engine and an evidence vault.
- **Fundraising workspace.** Materials, investor profiles, a CRM, watermarked data rooms and deck
  analytics, with Gmail, Google Calendar and LinkedIn-export integrations.
- **Built-in signing.** Encrypted signing envelopes with a tamper-evident audit trail.
- **A proactive agent.** It answers and drafts on request, and sweeps the record for compliance gaps,
  missing approvals, stalled legal work and fundraising signals. It proposes; a person approves.
- **An open investor database.** A structured, sourced dataset in [`data/investors`](data/investors).

## What it is not

OpenCharter is software. It is not a law firm, broker-dealer, transfer agent or filing agent, and
nothing in it is legal, tax or investment advice. It prepares, tracks and routes work to the people
licensed to do it.

## Stack

Next.js, Supabase, LangChain and LangGraph, TypeScript. See
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Repository guide

| Path | Purpose |
| --- | --- |
| [`AGENTS.md`](AGENTS.md) | Instructions for coding agents (Claude Code and Codex) |
| [`docs/PRODUCT.md`](docs/PRODUCT.md) | Feature requirements |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Technical design |
| [`docs/DESIGN.md`](docs/DESIGN.md) | UI and motion guidelines |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Threat model and security rules |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Milestones and exit tests |
| [`docs/agents/`](docs/agents) | Multi-agent build protocol and kickoff prompt |
| [`data/investors/`](data/investors) | Open investor database |

## Running it

Use Node.js 24 LTS, pnpm 12.25.1, Bash and Docker for local development. Install the pinned pnpm
with `npm install --global pnpm@12.25.1` or use a Corepack installation.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open <http://127.0.0.1:3000>. The web liveness endpoint is
<http://127.0.0.1:3000/api/health>. The worker liveness endpoint is
<http://127.0.0.1:3001/health>. Change the worker's port with `WORKER_HEALTH_PORT`. The health
checks can run with no credentials. They verify that each process is serving HTTP requests.

For database features, start the local Supabase project with `pnpm db:start` and apply the
migrations with `pnpm db:migrate`. Configuration keys are listed in [`.env.example`](.env.example).
The worker's `start` and `dev` commands load the optional repository-root `.env.local` before importing
the worker application. Inherited environment values take precedence. Restart the worker after editing
`.env.local` in development. Next.js reads `apps/web/.env.local`.
Credentialed Agent requests require Linux with a readable `/proc/self/environ` and diagnostics disabled
at startup. See the [Agent runtime privacy requirements](docs/agent-privacy.md#network-diagnostics).
Configure the public Supabase URL and client key for each service that uses Supabase. Keep worker credentials in the
root file. Root `pnpm dev` runs Turbo in strict mode. Both tasks receive `APP_URL`, `NEXT_PUBLIC_*`
and `PORT` from the shell. The web task also receives SMTP settings and `VAULT_WORKER_ORIGIN`.
The worker task also receives `WORKER_HEALTH_PORT`, `WORKER_EXTRACTION_COMPANY_ID`,
`APP_ENCRYPTION_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `OPENCHARTER_CONVERTER_LIBREOFFICE`.
For other settings use the service's `.env.local` file or launch it directly with
`pnpm --filter @opencharter/web dev` or `pnpm --filter @opencharter/worker dev`.
Extraction polling is off by default. See the [worker setup](docs/worker-vault.md) to enable it
for one company and configure the private vault transport.

Run `pnpm db:start` before requesting or opening a local sign-in link and after restarting the
local Kong container. The command starts Postgres, Kong, Auth, PostgREST and Mailpit, disables
Kong request logging, verifies that published ports bind only to loopback, checks the verification
endpoint with a synthetic token and verifies that Auth requires mailbox confirmation. See the
[database setup instructions](docs/DATABASE.md) for Docker requirements, existing local projects
and hosted deployments. The app can send invitations through this Mailpit using
`SMTP_HOST=127.0.0.1`, `SMTP_PORT=54325` and `SMTP_FROM=opencharter@example.test`. Supabase Auth
sends its own email to Mailpit.
Open the local inbox at <http://127.0.0.1:54324>.

For local sign-in, use the root `pnpm dev` or `pnpm --filter @opencharter/web dev`. Both bind Next.js
to loopback, disable its development span recording and trace uploads, and omit the callback from
incoming request logs. Raw `next dev` can save callback queries in `apps/web/.next/dev/trace`. Stop
older dev servers before removing earlier local traces and handle any retained copies as sensitive.
See the [authentication decision](docs/decisions/0006-membership-invitations.md) for the pinned
framework behavior and the upgrade check.

| Command | What it runs |
| --- | --- |
| `pnpm lint` | Workspace ESLint and Prettier checks |
| `pnpm typecheck` | TypeScript checks across the workspace |
| `pnpm test` | Vitest unit tests |
| `pnpm test:e2e` | All Playwright checks in Chromium. Install the browser first with `pnpm exec playwright install chromium`. Docker is required by the authenticated checks. |
| `pnpm exec playwright test` | Web and worker smoke checks. No Supabase stack is required. |
| `pnpm test:e2e:auth` | Authenticated browser tests with a production web build, a disposable local Supabase database and Mailpit. |
| `pnpm test:db` | Database and RLS tests against the local Supabase stack |
| `pnpm db:seed` | Opt-in seed for [the local Lumen Labs demo](docs/DEMO.md) |
| `pnpm test:evals` | Offline agent evaluations, required in CI |
| `pnpm test:evals:live` | Explicit local opt-in for [milestone review](docs/agent-evals.md#local-milestone-review) |
| `python3 data/investors/tools/validate.py` | Investor dataset validation. Install the [Python requirements](data/investors/tools/requirements.txt) first. |

The database commands expect scripts under `scripts/db/`. An unavailable database script or an
empty evaluation suite exits with a failure status.

See the [health smoke test guide](docs/health-browser-testing.md) for the loopback listeners,
environment isolation and cleanup checks.

The authenticated browser runner applies the checkout's migrations to a new project on free
loopback ports and removes that project's database, mailbox and network when the run ends. It
uses the same setup in CI. Stop any processes on the Playwright web and worker ports, 3400 and
3401, before a run. See the [authentication decision](docs/decisions/0006-membership-invitations.md)
for deployment logging requirements.

For local browser tests that exercise worker authorization, encryption and document inspection,
enable the [disposable vault worker](docs/vault-browser-testing.md).

The hosted workflow verifies the Linux amd64 content of
`public.ecr.aws/supabase/postgres:17.12.0.006` on the local Docker socket before the inbox
concurrency check and again after the isolated database and browser suites. A verified local
image is reused. If the reference is missing, the helper pulls the immutable platform digest,
tags it with the reference used by the concurrency scripts, and verifies the local reference
again. A stale or unexpected local image fails verification.

Pulls start with Supabase's public ECR repository. After a classified transient registry
failure, the next attempt switches between ECR and Supabase's Docker Hub repository using the
same digest. [Decision 0064](docs/decisions/0064-postgres-race-image-identity.md) records the
official release provenance, digest and licence verification, and update procedure.

Each preparation has a 330-second monotonic deadline, leaving 30 seconds of the six-minute step
for cleanup and runner overhead. It allows up to five pulls within the existing eight Docker
calls, reserving a call each for the initial inspection, the local tag and the final inspection.
Each local call has a 10-second timeout. Pulls have a 90-second timeout, shortened as needed to
reserve 20 seconds for the local tag and final inspection. After transient failures, the waits
before further attempts are 5, 10, 20 and 40 seconds, each with up to 3 seconds of random jitter.
Preparation ends if the next wait would use up the pull budget.

If a temporary registry outage outlasts these attempts, rerun the failed `workspace` job under
the pull request's `verify` workflow once a registry recovers. Permanent pull errors, command
timeouts and failed local verification end the step immediately. Docker output stays out of
diagnostics. Run the isolated helper tests with `python3 .github/ci/test_prepare_race_image.py`.
The timing limits are fixed in the helper, which uses the runner's Docker CLI and Python standard
library.

### Milestone verification queue

The `verify` workflow groups first-attempt pushes by their full `milestone/**` branch ref.
An executing workflow finishes, and the single waiting slot keeps the most recently queued push.
GitHub can replace an earlier waiting run before any of its jobs start. Queue ordering is
[not guaranteed by GitHub](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency).
Concurrency keys are case-insensitive. Use a single canonical branch name
`milestone/M<n>` for each milestone and avoid aliases that differ only in case.

Pull requests, `main` pushes and all reruns get distinct keys based on the run ID and attempt.
Pull request branch names never enter the key. The `opencharter-verify-` prefix is reserved for
this workflow. Documentation changes follow the same verification rules as code changes.

At every milestone review, require a fresh, successful full `verify` run for the exact current milestone
head SHA. If that head's run was superseded or failed, rerun it and verify the successful result
before completing the review. Recheck the head if the branch advances during verification.

Run `python3 .github/ci/test_prepare_race_image.py` to check the workflow's concurrency grouping
and the race image helper. These checks use the Python standard library and are covered by the
repository licence.

## Licence

OpenCharter code and documentation, including the investor database schemas and tools, are licensed
under [AGPL-3.0-or-later](LICENSE).

The [investor dataset](data/investors/README.md) is licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](data/investors/LICENSE).

The [Open Cap Format v1.2.1 reference schemas](packages/equity/ocf-schema/NOTICE.md) are unmodified
third-party specification material. Copyright © 2026 Open Cap Table Coalition. The schemas are
separately distributed under the Coalition's [Schema and Documentation License](packages/equity/ocf-schema/LICENSE.md),
which requires attribution and restricts publication of modified specifications. See the
[provenance and maintenance procedure](docs/decisions/0014-ocf-reference.md).
