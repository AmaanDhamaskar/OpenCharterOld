# Interactive agent record readers

Create `createAgentRunReaders(env, input)` in the worker after verifying the
interactive run. Supply the T02-issued grant and the original
`AgentJournalSession` and Auth session ID from trusted server context. The
session contains the run binding, run ID and current actor bearer. Each enabled
reader uses that bearer with the public Supabase key to check the exact company,
actor, membership ID and microsecond version, workspace, task and active run
before and after access. A queued or running run can read. A changed or
terminal run cannot release evidence.

- For `answerLedger`, pass `readLedger` and the server-selected question,
  revision and default civil cutoff. Set `ledgerRevision` to the same verified
  revision when building the readers. The actual call can set a civil cutoff.
  Identify holders and classes from authorized UI or worker context. The bound
  Equity reader uses RLS and verifies every page, the complete immutable
  revision and the exact live grant. After the final head and membership
  confirmation, the worker rechecks the exact run under the same deadline and
  cancellation signal before releasing the snapshot. The skill uses Equity's
  deterministic totals and derives citations from the verified rows.
  [Ledger answers](agent-ledger-answers.md)
- For `answerVaultQuestion`, pass `vaultReaders` and the bound grant. Supply
  the worker's configured company key wrapper when creating the readers. The
  skill's bounded text query is the only model input. The adapter resolves
  source identity through the active workspace, excluding privileged and
  unsupported sealed material before requesting any audited content. The skill
  verifies snippets against independently read pages and derives exact
  document, version, page and quote citations. Surface partial search coverage.
  [Vault answers](agent-vault-answers.md) · [Audited vault reader](agent-vault-reader.md)
- For `readObligations`, set `complianceSelection` from verified interaction
  context. The parsed tool call accepts an empty input. The reader checks the
  exact selection or the bounded, explicitly filtered list and derives each
  citation from the returned company, obligation and revision. Surface gaps
  and partial coverage. A closure run can read only its selected open
  obligation through this tool.
  [Compliance reader](agent-compliance-reader.md)

A reader can be unavailable when the task does not grant the tool, the trusted
selection is missing or deployment configuration is incomplete. Propagate the
run's cancellation signal to every skill and read. Treat copied source text,
display labels, reviewed values and manual source citations as plain text.
Reauthorize citation navigation and check the referenced version or revision.
When composing a record summary, attach the same issued grant to the verified
results and supply the current selections independently of the answers.
[Record summary drafts](agent-drafts.md)

## Restart and configuration

All three reads require the original live interactive Auth session after a
worker restart. The server must verify a fresh bearer for that same actor and
Auth session before recreating the readers. The worker keeps bearers only in
memory and does not resume a read if the original session cannot be verified.
The recorded run and grant IDs do not confer access on a service account
or another sign-in.

Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. The
audited vault adapter also uses the existing service credential and company
key wrapper for its scoped vault RPCs. Follow the vault reader's instructions
to verify commit-only gateway behavior before setting
`AGENT_VAULT_COMMIT_ONLY_GATEWAY`. The actor's authorization is checked with
the actor bearer throughout. Keep the Data API row limit at least 250 to
support full Equity pages and the vault metadata lookahead.

## Shared worker transports

The actor's Auth and membership checks in Vault and Equity, Vault history
title checks, and the journal and history Auth checks use shared worker
transports. Vault page and search reads also use the shared service-role
transport for extraction status, audited derivatives and term decisions.
These exchanges check the worker's diagnostics immediately before dispatch
and use their existing unavailable responses when a check fails. The Core
Equity ledger reader issues its own requests for the ledger snapshot.

Use HTTPS with a trusted certificate for remote Supabase. The shared native
RPC clients require certificate verification explicitly. The shared session
fetch refuses HTTPS when `NODE_TLS_REJECT_UNAUTHORIZED=0`. Plain HTTP
continues to work only on `127.0.0.1` for local development. The existing
response limits apply to all of these exchanges.

Run these transports on Linux with readable `/proc/self/environ`. Start the
worker with Node network diagnostics and TLS key logging disabled and leave
them off while it runs. These settings also apply to standalone Vault and
Equity operations that use the same Auth, membership or Vault read exchanges.
[Agent network diagnostics](agent-privacy.md#network-diagnostics)

The readers use Node.js 24 and existing OpenCharter worker, Core, Equity,
Agent and Signing code under AGPL-3.0-or-later. Zod 4.6.7 uses MIT. No new
dependencies, environment settings, migrations or model calls are required.
