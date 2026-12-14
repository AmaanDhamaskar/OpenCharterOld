# OpenCharter architecture

This document fixes the decisions that tasks must follow. Where it says "decide in M0", the
orchestrator records the choice in `docs/decisions/`.

## 1. System overview

```
 People (team, operators, guests)
            |
      apps/web  (Next.js)  ---------------------------+
            |                                          |
      Supabase: Postgres + Auth + Storage + RLS        |
            |            ^                             |
        job queues, scheduler (pg_cron)                |
            |            |                             |
      apps/worker (Node): LangGraph runs, sweeps, extraction, rendering
            |
   outside: model provider (deployer's key), Google Workspace MCP, Carta MCP, SMTP
```

- The web app handles interactive requests and streams assistant responses.
- Anything that can outlive a request (sweeps, extraction, page rendering, long agent runs) is a job
  on the queue, executed by the worker.
- Extraction uses a [PostgreSQL work table](decisions/0010-extraction-jobs.md) with one job per
  eligible version. Tenant policies, leases and retry state apply to the same row. The worker polls
  for its configured company. The pgmq design for agent runs and scheduled sweeps belongs to M3.
- The worker is the only place that holds long-lived service credentials. Every query it makes is
  scoped by `company_id` taken from the job, never from model output.

## 2. Repository layout

See `AGENTS.md` section 4. pnpm workspaces with Turborepo. Each package has its own tests and exports
a narrow public API from `src/index.ts`.

## 3. Data model (outline)

All tables have `id uuid`, `company_id uuid`, `created_at`, `updated_at`, `created_by`. RLS on all.

| Area | Tables |
| --- | --- |
| Tenancy | `companies`, `memberships` (user, role, workspace scopes), `invitations` |
| Directory | `company_profiles`, `people`, `organizations`, `roles_held` (officer, director history) |
| Vault | `documents`, `document_versions`, `document_tags`, `document_extraction_jobs`, `document_extraction_results`, `document_term_decisions` |
| Events | `events` (append-only), `audit_log` (append-only) |
| Equity | `ocf_objects` (type, ocf_id, jsonb payload, source: native or external), `ocf_transactions`, `scenarios` |
| Governance | `approvals`, `consents`, `meetings`, `minutes`, `rights` |
| Legal | `matters`, `matter_messages`, `review_items`, `templates`, `clauses`, `requests`, `contract_terms` |
| Compliance | `obligations`, `filings`, `evidence`, `rule_runs` |
| Fundraising | `investors` (instance copy of open data plus private fields), `investor_people`, `pipeline_entries`, `interactions`, `investor_groups`, `materials`, `rooms`, `room_members`, `share_links`, `view_sessions`, `view_events`, `network_connections` |
| Signing | `envelopes`, `envelope_documents`, `envelope_recipients`, `envelope_fields`, `signing_events` (hash-chained) |
| Agent | `agent_runs`, `agent_actions` (proposed, approved, executed, rejected), `findings`, `sweep_schedules`, `integrations` (encrypted tokens) |
| Keys | `company_keys` (wrapped data keys) |

Notes:

- **OCF storage.** `ocf_objects.payload` holds the OCF object as JSON, validated against the official
  schema for its `object_type`. Generated columns and views give relational access for queries. The
  export job writes the standard OCF file set from these rows without transformation.
- **Append-only tables** reject UPDATE and DELETE through triggers.
- **Point-in-time views** use [workspace events](workspace-history.md) at an inclusive UTC cutoff.
  Equity reconstruction also needs dated OCF transactions from M2.
- **Vault storage.** The worker [encrypts the original and each derivative](decisions/0008-document-encryption.md)
  separately. The bounded payloads live in PostgreSQL so metadata, versions and events commit together.
  [Human decisions](decisions/0011-term-decisions.md) retain their own encrypted evidence and actor.
  [Search](vault-search.md) scans audited, authorized text for current nonprivileged versions in
  small batches. The offline ranker covers lexical matches and four English concepts.
- **Record links.** [Company records](decisions/0007-record-vault.md) and
  [manual obligations](decisions/0012-manual-obligations.md) reference exact versions in their own
  workspace. Add typed links for transactions, approvals and envelopes as their tables arrive.

## 4. Access control

- Authentication: Supabase Auth (email magic link and password; SSO later).
- `memberships` holds one row per user per company with `role` and `workspace_scopes text[]`.
- SQL helper functions, `security definer` and tested: `is_member(company_id)`,
  `has_role(company_id, roles text[])`, `has_scope(company_id, scope text)`,
  `can_see_privileged(company_id)`.
- Policies use these helpers only. No policy contains ad hoc logic.
- Guests (signers, room viewers) do not get Supabase users. They use signed, expiring, single-purpose
  tokens validated by server routes that read through narrowly scoped database functions.
- RLS tests run for every table and every role: a positive case and a negative case each for select,
  insert, update and delete.

## 5. Encryption

- Envelope encryption. `APP_ENCRYPTION_KEY` (master key) wraps one data key per company, stored in
  `company_keys`. Documents and integration tokens are encrypted with AES-256-GCM using keys derived
  from the company key.
- Signing envelopes use a per-envelope key wrapped by the company key.
- Sealed mode: the envelope key is derived in the browser from a passphrase and never sent to the
  server. Server-side features (extraction, agent access, server watermarking) are unavailable for
  sealed envelopes, and the UI says so.
- Key rotation procedure documented in M9.
- Describe this accurately in product copy: "encrypted at rest with keys held by your deployment".
  Do not claim end-to-end encryption except for sealed envelopes.

## 6. Equity engine (`packages/equity`)

- Pure functions over OCF data: `buildCapTable(objects, asOf)`, `convertSafes(...)`,
  `priceRound(...)`, `waterfall(...)`.
- Exact arithmetic: integers for share counts, a decimal library for prices and currency. Rounding
  rules are explicit parameters and are tested.
- No I/O, no clock, no randomness, no model calls.
- Golden cases in `packages/equity/test/golden/*.json`: inputs, expected outputs and a note on how the
  expected values were derived.
- OCF schemas are vendored at a pinned release tag in `packages/equity/ocf-schema/` with a script to
  update them. Record the tag in `docs/decisions/`.

## 7. Agent (`packages/agent`, `apps/worker`)

### Graphs

- `assistant`: tool-using loop for interactive requests, streamed to the UI.
- One graph per sweep: `detect` (deterministic queries and rule evaluation) -> `dedupe` ->
  `explain` (model writes the finding text and a proposed next step) -> `file` (insert findings).
- `extraction`: document -> structured suggestion with per-field source spans -> pending confirmation.

State is checkpointed in Postgres. Human approval uses LangGraph interrupts tied to `agent_actions`.

### Tools and tiers

| Tier | Examples | Gate |
| --- | --- | --- |
| Read | search documents, read cap table, list obligations, read Gmail threads from allowed senders | Role scope of the requesting user or the sweep's configured scope |
| Draft | create a document draft, create a scenario, create a Gmail draft, propose a finding | None; drafts are visibly drafts |
| Effectful | send for signature, share a room, create a calendar event, record a ledger transaction, close an obligation, change a filing status | Row in `agent_actions` must be `approved` by a user with authority; the executor re-checks authority at execution time |

No tool sends email directly. Outbound investor email exists only as a Gmail draft the user sends.

### Untrusted content

- Email bodies, document text, web pages and MCP tool results are wrapped and labelled as untrusted
  before reaching the model.
- Tool permissions come from the run's configuration, fixed before any untrusted content is read.
- A run that read untrusted content cannot request new tools or wider scopes.
- Prompt-injection cases are part of the evaluation suite.

### Models

- `packages/agent/src/models` exposes `getModel(task)` where task is `extraction`, `drafting`,
  `reasoning` or `default`. It reads provider and model ids from configuration and returns a LangChain
  chat model. Supported providers at launch: OpenAI, Anthropic, Google, and any OpenAI-compatible
  endpoint.
- Structured output with Zod schemas for every model call that feeds code.
- Token and cost accounting per run in `agent_runs`; the worker enforces the monthly ceiling.

### Scheduling

- `sweep_schedules` rows define cadence per sweep. `pg_cron` enqueues jobs to `pgmq`; the worker
  consumes them. Record changes also enqueue targeted sweeps (for example, a new transaction triggers
  the record-integrity sweep for that transaction).

## 8. Rules (`packages/rules`, `rules/`)

- A rule pack is a directory `rules/<jurisdiction>/` of YAML files, one rule per file, plus a pack
  manifest with version and last-reviewed date.
- Rule fields: `id`, `title`, `trigger` (event type or calendar), `conditions`, `deadline`
  (offset or fixed date with time zone), `responsible_role`, `description`, `sources[]` (citation and
  URL), `last_reviewed`, `reviewed_by` (optional).
- The engine is deterministic and unit-tested per rule with fixture facts.
- Rules never state conclusions about a specific company's legal position. They create an obligation
  "to review" or "due", name the source and route to a role.

## 9. Documents, rooms and analytics

- PDF is the canonical format for signing and sharing. Office files are converted on upload by the
  worker.
- Shared pages are rendered to images by the worker with the watermark burned in per viewer. The
  viewer never receives the original file unless download is allowed.
- The viewer client sends visibility-aware heartbeats (page, timestamps). `view_events` stores raw
  events; aggregates are computed in SQL.
- Viewer notice (FR-20) is part of the viewer shell and cannot be disabled, only reworded.

## 10. Signing (`packages/signing`)

- Flow: prepare -> send -> recipient verifies email code -> consents -> signs -> seal -> certificate.
- `signing_events` is hash-chained: each row stores the hash of the previous row's canonical JSON.
- Sealing applies a PDF digital signature with the instance certificate (self-signed by default,
  generated at setup; replaceable).
- Provider adapter interface so the built-in service can be swapped.

## 11. Integrations

- MCP clients for Google Workspace and Carta run in the worker. OAuth tokens are stored encrypted in
  `integrations`, per user.
- Google: document the Workspace "internal app" setup as the default. Request the narrowest scopes
  that work. Gmail reading is limited to a user-chosen label or to senders matching known investors
  and operators.
- Carta: read-only mirror. Treat every response as untrusted input and map it through Zod into OCF.
- LinkedIn: parse the user's uploaded export locally in the worker. Store connections in
  `network_connections` for that company only.
- Every connector has an interface, a fake for tests, and recorded fixtures.

## 12. Web application

- App Router with server components by default; client components only where interaction needs them.
- Route groups per workspace: `/equity`, `/legal`, `/compliance`, `/governance`, `/fundraising`,
  plus `/inbox` (approvals and findings), `/vault`, `/settings`.
- Public routes: `/s/<token>` (signing), `/v/<token>` (viewer), `/r/<token>` (room).
- A persistent agent panel and a command palette are available on every authenticated page.
- Server actions validate with Zod and call domain functions in `packages/core`; they never contain
  business rules.

## 13. Testing strategy

| Layer | Tooling | Gate |
| --- | --- | --- |
| Equity engine | Vitest with golden cases and property tests | 100% of golden cases |
| Domain logic | Vitest | Required for every task |
| Database | Local Supabase; policy tests per table and role; migration up tests | Required for every schema task |
| Agent | Mocked-model unit tests; live evals behind `pnpm test:evals` | Evals at milestones |
| UI | Playwright flows per workspace against the demo company | Required for UI tasks |
| Data | `data/investors/tools/validate.py` | Required when data or schemas change |

## 14. Deployment

- `docker-compose.yml`: web, worker, and optionally the Supabase stack.
- Alternative: Vercel (web) plus hosted Supabase plus one container for the worker.
- Health endpoints for web and worker. Structured logs without document contents or secrets.
