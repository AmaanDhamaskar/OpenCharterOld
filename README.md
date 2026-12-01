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

Not yet runnable. Setup instructions land with milestone M0. Configuration is listed in
[`.env.example`](.env.example).

## Licence

OpenCharter code and documentation, including the investor database schemas and tools, are licensed
under [AGPL-3.0-or-later](LICENSE).

The [investor dataset](data/investors/README.md) is licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](data/investors/LICENSE).
