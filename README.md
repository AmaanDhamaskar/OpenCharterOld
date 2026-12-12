# OpenCharter

Open-source, AI-native legal and corporate governance workspace for startups.

**Status: pre-alpha.** This repository currently holds the specification, the build protocol and the
open investor database structure. The application is built milestone by milestone from
[`docs/ROADMAP.md`](docs/ROADMAP.md).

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

For database features, start the local Supabase project with `pnpm supabase start` and apply the
migrations with `pnpm db:migrate`. Configuration keys are listed in [`.env.example`](.env.example).
The worker reads `.env.local` in the repository root. Next.js reads `apps/web/.env.local`. Put the
public Supabase URL and client key in the web file and keep worker credentials in the root file.
Root `pnpm dev` runs Turbo in strict mode. Its application environment allowlist is `APP_URL`,
`NEXT_PUBLIC_*`, `PORT` and `WORKER_HEALTH_PORT`. For other settings, use the `.env.local` files or
launch a service directly with `pnpm --filter @opencharter/web dev` or
`pnpm --filter @opencharter/worker dev` to use its shell environment.

| Command | What it runs |
| --- | --- |
| `pnpm lint` | Workspace ESLint and Prettier checks |
| `pnpm typecheck` | TypeScript checks across the workspace |
| `pnpm test` | Vitest unit tests |
| `pnpm test:e2e` | Playwright in Chromium. Install the browser first with `pnpm exec playwright install chromium`. |
| `pnpm test:db` | Database and RLS tests against the local Supabase stack |
| `pnpm db:seed` | Opt-in seed for [the local Lumen Labs demo](docs/DEMO.md) |
| `pnpm test:evals` | Agent evaluation suite, when present and explicitly run |
| `python3 data/investors/tools/validate.py` | Investor dataset validation. Install the [Python requirements](data/investors/tools/requirements.txt) first. |

The database commands expect scripts under `scripts/db/`. An unavailable database script or an
empty evaluation suite exits with a failure status.

## Licence

OpenCharter code and documentation, including the investor database schemas and tools, are licensed
under [AGPL-3.0-or-later](LICENSE).

The [investor dataset](data/investors/README.md) is licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](data/investors/LICENSE).
