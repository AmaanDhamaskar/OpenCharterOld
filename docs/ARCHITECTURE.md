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
- The private worker serves interactive requests over a server-to-server route. It polls separate
  queues for background extraction, agent decision continuations and sweeps.
- Extraction uses a [PostgreSQL work table](decisions/0010-extraction-jobs.md) with one job per
  eligible version. Tenant policies, leases and retry state apply to the same row. The worker polls
  for its configured company.
- The [private PostgreSQL agent queue](decisions/0021-agent-queue.md) binds decisions and sweeps to
  their company and run. Workers claim time-limited leases and present the current token to settle
  a job. Interactive graph ownership comes from a brokered live Auth session.
- Long-lived service credentials stay in the worker. Worker queries bind `company_id` to verified
  request authority or the configured tenant and exact job claim.

## 2. Repository layout

See `AGENTS.md` section 4. pnpm workspaces with Turborepo. Each package has its own tests and exports
a narrow public API from `src/index.ts`.

## 3. Data model (outline)

Every table carries `company_id` and uses RLS. Mutable records generally carry `id`, `created_at`,
`updated_at` and `created_by`. The immutable Equity journals use operation-specific identity and
time fields.

| Area | Tables |
| --- | --- |
| Tenancy | `companies`, `memberships` (user, role, workspace scopes), `invitations` |
| Directory | `company_profiles`, `people`, `organizations`, `roles_held` (officer, director history) |
| Vault | `documents`, `document_versions`, `document_tags`, `document_extraction_jobs`, `document_extraction_results`, `document_term_decisions` |
| Events | `events` (append-only), `audit_log` (append-only) |
| Equity | `ocf_objects`, `equity_postings`, `equity_proposals`, `equity_decisions`, `scenarios`, `scenario_share_requests`, `scenario_share_decisions` |
| Governance | `approvals`, `consents`, `meetings`, `minutes`, `rights` |
| Legal | `matters`, `matter_messages`, `review_items`, `templates`, `clauses`, `requests`, `contract_terms` |
| Compliance | `obligations`, `filings`, `evidence`, `rule_runs` |
| Fundraising | `investors` (instance copy of open data plus private fields), `investor_people`, `pipeline_entries`, `interactions`, `investor_groups`, `materials`, `rooms`, `room_members`, `share_links`, `view_sessions`, `view_events`, `network_connections` |
| Signing | `envelopes`, `envelope_documents`, `envelope_recipients`, `envelope_fields`, `signing_events` (hash-chained) |
| Agent | Private `agent_runs`, `agent_run_events`, `agent_jobs`, `agent_actions`, `agent_action_reviews`, `agent_action_decisions`, `agent_action_executions`, `agent_findings`, `agent_finding_versions`, `sweep_schedules` |
| Keys | `company_keys` (wrapped data keys) |

Notes:

- **OCF storage.** `ocf_objects.payload` is the authoritative OCF JSONB, including transactions,
  references and original decimal strings. `object_type` and `ocf_id` match literal payload fields.
  Each object belongs to a private `equity_postings` journal entry in the same company. Revision zero
  is empty. Read the complete ledger in ascending `(ledger_revision, position)` order.
  `post_native` records `native` provenance. `import_ocf` starts an empty ledger with `external`
  provenance. The proposal preserves selected manifest metadata and a package digest. Subsequent
  native postings may extend that ledger.
  M8's Carta mirror keeps Carta as the ledger of record.
  [Storage](equity-storage.md) · [Storage migration](../supabase/migrations/20261201001800_equity_posting_storage.sql) · [OCF import](ocf-import.md) · [M8](ROADMAP.md#m8-integrations)
- **Append-only tables** reject UPDATE and DELETE through triggers.
- **Point-in-time views** use [workspace events](workspace-history.md) at an inclusive UTC cutoff.
  Equity uses the checked OCF revision and replays dated records through an inclusive civil cutoff.
- **Vault storage.** The worker [encrypts the original and each derivative](decisions/0008-document-encryption.md)
  separately. The bounded payloads live in PostgreSQL so metadata, versions and events commit together.
  [Human decisions](decisions/0011-term-decisions.md) retain their own encrypted evidence and actor.
  [Search](vault-search.md) scans audited, authorized text for current nonprivileged versions in
  small batches. The offline ranker covers lexical matches and four English concepts.
- **Record links.** [Company records](decisions/0007-record-vault.md) and
  [manual obligations](decisions/0012-manual-obligations.md) reference exact versions in their own
  workspace. Equity selects schema-validated `TX_` records and the `CE_STAKEHOLDER_RELATIONSHIP`
  and `CE_STAKEHOLDER_STATUS` events. Each transaction can carry separate instrument and corporate
  consent links to exact vault versions. The review digest binds those links. A posted row joins
  through its same-company posting, approved request and decision to the immutable proposal.
  The evidence reader checks each link against the current nonprivileged Equity vault catalog and
  reports missing instrument and consent separately. M4 and M5 can add signature envelope and
  governance consent links when those records exist.
  [Transaction evidence](equity-transaction-sources.md) · [Evidence migration](../supabase/migrations/20261201002400_equity_transaction_sources.sql)

## 4. Access control

- Authentication: Supabase Auth (email magic link and password; SSO later).
- `memberships` holds one row per user per company with `role` and `workspace_scopes text[]`.
- SQL helper functions, `security definer` and tested: `is_member(company_id)`,
  `has_role(company_id, roles text[])`, `has_scope(company_id, scope text)`,
  `can_see_privileged(company_id)`.
- Policies use these helpers only. No policy contains ad hoc logic.
- Guests do not get Supabase users. Signing and secure-send guests redeem a signed, expiring,
  single-purpose invitation by explicit POST and verify an independent code sent to the approved
  mailbox. The short-lived guest session is scoped to the exact purpose, revision and assignment.
  Scoped server operations recheck current grants and audit each release. Room guests use the
  separate room flow.
- RLS tests run for every table and every role: a positive case and a negative case each for select,
  insert, update and delete.

## 5. Encryption

- Envelope encryption. `APP_ENCRYPTION_KEY` (master key) wraps one data key per company, stored in
  `company_keys`. Documents and integration tokens are encrypted with AES-256-GCM using keys derived
  from the company key.
- The [standard payload helper](signing-payloads.md) protects scoped standard envelope content
  under a per-envelope key wrapped by the company key.
- Sealed mode keeps passphrases, keys and decrypted content in authorized browsers.
  The shared document key covers only artifacts approved for every participant. Signer-private
  submissions use separate browser-held key material and authenticated contexts scoped to the
  respective signer and designated assembler. The deployment stores ciphertext and the opaque
  bindings required for authorization and issuance. Extraction, Agent access and server watermarking are unavailable for sealed
  content. The [PDF contract](signing-pdf.md#authenticated-artifact-contexts) defines separate
  contexts for input, normalized, candidate and final bytes.
- The private mail and signing service uses a [separate company-key domain](decisions/0035-signing-metadata.md)
  for the exact approved mailbox and server-observed signing IP evidence in either mode.
  Access and disclosure require scoped audit. Keep private completion evidence out of the
  shared content key and PDFs.
- Key rotation procedure documented in M9.
- Describe standard content as "encrypted at rest with keys held by your deployment".
  Describe sealed content as browser-encrypted and disclose the private delivery and evidence
  metadata the deployment can read.

## 6. Equity engine (`packages/equity`)

### Posting and review

An active admin or Equity-scoped member may propose a native batch or import. A current active
admin reviews the exact operation, effects, prior revision, and evidence and explicitly approves
or rejects the immutable proposal. Approval authorizes ledger entry. The underlying corporate
consent has its own evidence requirement. Agent effect approval is separately recorded and
verified under current authority. M3's implemented effect is manual obligation closure.
[Agent action boundary](#tool-authorization-and-untrusted-content)
[Proposal storage](equity-proposals.md) · [Admin decisions](equity-approvals.md) · [Decision migration](../supabase/migrations/20261201002000_equity_decisions.sql)

The [web decision client](../apps/web/lib/equity/decision-client.ts) records and independently
reads back the human decision before dispatching an approval to the private worker. The worker
validates the OCF batch against the pinned schemas on proposal submission and again on execution.
It checks cross-object references, supported history and resulting state against the verified
revision. The worker-only `commit_equity_posting` checks the exact approval, batch and review
digests under the company lock. For a new posting it also rechecks the approved head, live
accounts, exact proposer and approver grants, and current eligibility of the reviewed evidence
versions. It consumes the approval and commits one complete journal entry, all its OCF rows, the
history event and the audit entry together. An exact retry can recover the committed receipt.
Direct table writes are denied, including to the worker's service role.
[Worker posting service](equity-service.md) · [Posting migration](../supabase/migrations/20261201002300_equity_atomic_posting.sql) · [Active-account migration](../supabase/migrations/20261201003600_active_equity_decisions.sql)

### Verified reads and downloads

The [server ledger reader](../apps/web/lib/equity/ledger-read.ts) uses the caller's bearer and an
explicit company filter under RLS. Admins have Equity access by default. Members, counsel and
finance need the Equity scope. The reader pins bounded pages to a revision, verifies exact counts,
identities and continuity, and anchors the result with matching head and grant checks around
fresh Auth verification. Holder access uses a separately authorized narrow projection.
[Ledger reader contract](equity-reading.md) · [Active account checks](equity-active-sessions.md) · [Read policy migration](../supabase/migrations/20261201003400_active_equity_sessions.sql) · [Holder access](holder-access.md)

The server handles an explicit same-origin [download POST](../apps/web/app/api/equity/download/route.ts).
`authorize_equity_export` checks the caller, exact current grant, revision and format under the
company lock and commits an authorization audit. The server verifies the receipt, prepares the
attachment and rechecks the session, workspace, grant and revision before returning bytes.
OCF ZIP contains a revalidated v1.2.1 file set for the checked revision. It preserves an import's
original manifest dates and comments while the import alone is the head. An extended revision
uses the authorization's UTC date and timestamp and retains the original comments. CSV reports
outstanding holdings by class and stakeholder through the authorization's UTC day.
[Downloads](ocf-export.md) · [Export authorization](equity-export-authorization.md) · [Export migration](../supabase/migrations/20261201002500_equity_export_audit.sql)

### Calculation and validation APIs

- The [package exports](../packages/equity/package.json) expose `ExactValue` and `RoundingMode`
  from `@opencharter/equity`. Use whole-share integers and decimal strings at input boundaries.
  Reduced `bigint` ratios preserve exact intermediates. Call `round(scale, mode)` or
  `format(scale, mode)` at an explicit precision boundary.
  [Arithmetic API](../packages/equity/README.md#api)
- The trusted `@opencharter/equity/validation` entry exports `validateOcfObject` and `validateOcfFile`.
  Runtime and CI use offline validation against the unchanged OCF v1.2.1 schemas in
  `packages/equity/ocf-schema/`. The reference update and licence are recorded in
  [decision 0014](decisions/0014-ocf-reference.md) and validation in
  [decision 0016](decisions/0016-ocf-validation.md).
- The Node-only `@opencharter/equity/server` entry exports `buildCapTable(records, asOf, dilutionPolicy)`,
  `previewEquityPosting`, `checkLedger`, `decodeOcfPackage` and `encodeOcfPackage`. Use
  `parseSimulationEnvelope`, `SCENARIO_ENGINE_VERSION`, `simulateScenario` and
  `compareSimulatedOwnership` for simulation and replay. `convertSafes`, `convertNote`,
  `calculatePoolTopUp`, `priceRound` and `waterfall` are internal engine functions. The simulation
  contract specifies confirmed terms, rounding and the supported financing and exit combinations.
  [Server exports](../packages/equity/src/server.ts) · [Cap table](cap-table.md) · [Simulation](equity-simulation.md)
- The TypeScript calculators are deterministic and have no I/O, clock, randomness or model calls.
  Golden cases in [the equity test directory](../packages/equity/test/golden) record inputs,
  expected outputs and how those values were derived.

### Private scenarios and authenticated shares

An eligible owner saves confirmed, versioned inputs and the exact source revision as an immutable
private record. The trusted worker verifies the workspace and grant, recomputes the simulation and
saves through a restricted RPC. Reopening uses an audited owner read and the verified historical
OCF prefix. Simulations, saves, comparisons and shares have no ledger write path.
[Private scenario storage](private-scenarios.md) · [Owner replay](private-scenario-reader.md) · [Scenario migration](../supabase/migrations/20261201003000_private_scenarios.sql)

The private schema holds the share request and decision journals. An owner requests a share for
one named, signed-in recipient with an existing Equity grant. An admin approves the exact
scenario, recipient, grant versions and expiry. The link carries only the company and request IDs. The [server share reader](../apps/web/lib/equity/shared-scenario-reader.ts)
requires the recipient's session and rechecks the recorded owner, recipient and approver grants,
expiry and revocation through audited reads. It supplies the saved envelope and verified historical
prefix for server-side replay. A recipient view renders only the approved read-only result and
safe display metadata. The link grants no additional workspace or ledger permissions.
[Share authorization](scenario-security.md) · [Share replay](shared-scenario-reader.md) · [Share migration](../supabase/migrations/20261201003100_scenario_shares.sql)

### Deployment

Set `WORKER_EQUITY_POSTING_ENABLED=1` for proposal and posting handlers and
`WORKER_EQUITY_SCENARIO_SAVE_ENABLED=1` for the private scenario save handler. These independent
switches default to disabled and belong on the private worker with its service credential.
Verify the effective worker RPC commit behavior and durable receipts before activating posting.
Use commit-only PostgREST for scenario saves, authenticated shares and audited downloads. Verify
durable writes and audits through the actual gateway in an isolated deployment.
[Posting activation](equity-service.md#deployment) · [Worker transaction mode](equity-worker-rpc.md#postgrest-transaction-mode) · [Save activation](scenario-save-transport.md#activation-and-verification) · [Share verification](scenario-security.md#deployment-and-verification)

## 7. Agent (`packages/agent`, `apps/worker`)

### Graphs and checkpoints

- The assistant reads current Equity, Compliance and Vault evidence and streams scoped results
  through the authenticated web broker. Drafts include record summaries and financing inputs.
  The simulator validates explicitly confirmed inputs and uses the deterministic Equity engine.
  [Assistant](assistant.md) · [Simulator](simulator-language.md)
- Sweeps read authorized facts, detect deterministically, then file deduplicated findings.
  Optional explanations receive bounded summaries and have a deterministic fallback.
  [Sweep worker](sweep-worker.md) · [Finding inbox](finding-inbox.md)
- LangGraph uses the application checkpoint saver backed by the encrypted PostgreSQL run journal.
  The worker must prove interactive invocation ownership or exact leased job authority before
  protected reads and appends. The leased key RPC resolves the canonical Vault key.
  [Checkpoint journal](agent-checkpoint-journal.md) · [Leased journal](leased-journal.md)
- A deliberate Compliance closure request creates an exact proposal and pauses for human review
  in the Approvals inbox. An edit makes a replacement that needs its own review and decision.
  [Closure confirmation](decisions/0023-closure-confirmation.md) · [Approvals](approvals-inbox.md)

### Tool authorization and untrusted content

| Tier | M3 examples | Gate |
| --- | --- | --- |
| Read | Search Vault evidence, answer a cap table question, list manual obligations | Current tenant, workspace, role and source authority |
| Draft | Record summary, editable financing inputs, finding explanation | Authorized run and bounded input and output. Confirmation is required to calculate an agent-drafted scenario. |
| Effectful | Complete an open manual obligation with an exact evidence version | Immutable human approval, current grants and a valid decision-job lease. The database verifies the obligation revision and evidence, then commits the effect, history, audit and receipt together. |

Every effectful agent tool, including future sending, sharing, filing, ledger and permission
changes, requires a recorded approval in `agent_actions` from a user with authority and a
fresh authority check at execution. Direct email sending is outside the agent's tool scope.
FR-10 investor outreach uses a Gmail draft that the user sends.
[Product requirements](PRODUCT.md#7-fundraising-workspace)

Untrusted text stays in data fields. Grant, command, scope and tool selection come from the
trusted request or job and stay fixed during execution. An answer can cite only evidence verified
for the run. Source navigation checks current access independently. Offline graph evaluations
exercise forged effects, privilege and citation provenance. Email, web and MCP ingestion
remain future production integrations. Their per-user OAuth tokens belong in encrypted
`integrations` storage.
[Model inputs](agent-inputs.md) · [Offline evaluations](agent-evals.md)

### Models

The private worker can use an explicit OpenAI, Anthropic, Google or OpenAI-compatible route.
Routes start disabled and can be overridden by task. The guarded transport validates structured
outputs and checks atomic reservations against per-run and monthly ceilings before provider
I/O. Prompts and replies never become identifiers or authority. The worker has deterministic
paths for the exit walkthrough. [Model settings](agent-model-settings.md) · [Runtime privacy](agent-privacy.md)

### Scheduling, continuation and history

An administrator explicitly enrolls Equity record-integrity and Compliance deadline sweeps. The
minute tick dispatches due cadences and eligible, coalesced source changes under the current
enrollment. The poller takes leases for one configured company. The same queue carries separately
approved, rejected or edited closure decisions. The private executor uses `execute_agent_action_job`
and confirms an immutable receipt in a separate transaction before surfacing an execution.
[Schedules](sweep-schedules.md) · [Event triggers](sweep-events.md) · [Decision jobs](agent-decision-jobs.md)

The interactive route calls the graph under the initiating user's live session. Polling handles
sweeps and action continuations with current grants and active leases. The separate history route
uses the viewer's current session and exact original grant, checks sources, and confirms the
audit before release. The web server then rechecks access and confirms a fresh worker projection.
[Private dispatch](agent-private-route.md) · [Polling](agent-polling.md) · [Run history](agent-run-history.md)

The four Agent activation switches default to off. Verify commit-only gateway behavior before
enabling private routes or polling. The walkthrough records the expected outcomes and safe
recovery steps. [M3 integration decision](decisions/0026-agent-integration.md) · [M3 exit walkthrough](DEMO.md#m3-agent-core-exit-walkthrough)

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
- In standard viewer-only delivery, preview-only grants release rendered pages and download
  grants can release the approved bytes. Preserve the existing per-viewer watermark for
  shared pages. Initial sealed signing requires every signer to receive preview and download
  grants for every reviewed PDF. Viewer-only secure send uses standard mode.
- Show the mandatory FR-20 access notice before any shared-link release. Optional
  visibility-aware heartbeats and engagement tracking follow the configured level. Truncate
  IP addresses before analytics storage and purge those records on their own schedule.
  Committed signing and sensitive-access audits remain in force regardless of tracking.
- Private certificate evidence includes one authoritative server-observed IP projection per
  recorded signing action when available. Disclose its use and retention before consent.
  [Notices and retention](signing.md#guest-credentials-and-evidence-privacy)

## 10. Signing (`packages/signing`)

- A current administrator authorizes the exact reviewed send or share. Signing requires
  email-code verification, electronic consent and individual signature confirmation.
  Standard signing supports ordered and parallel assignments with scoped document access.
  Standard viewer-only secure send ends at audited viewing or download.
- The proposed private signing service separates member, guest, provider and issuer calls.
  Its direct PostgreSQL transactions recheck live authority and confirm commit before release.
  [Signing service boundary](signing-service.md)
- Sealed mode stays off by default. After individual signatures, freeze the signing event
  prefix and bind the candidates to it. Each required signer explicitly confirms the full
  pinned candidate set in an attempt-scoped verified session after their browser validates
  the profile, the pinned review and their own prior signed fields. A current administrator
  separately authorizes sealing. The private issuer stages slot results and receipts
  privately. Only the designated assembler browser can retrieve a staged result set after
  all slots commit, under scoped assembly authorization. Verify exact covered bytes and
  the serialized issuance token on download after publication.
  [Sealed finalization](signing.md#seal-the-exact-browser-prepared-pdf)
- `signing_events` is append-only and hash-chained. Preserve the trusted frozen prefix and
  completion head and count separately. Keep private completion certificate evidence
  outside the delivered PDFs.
- The instance certificate is self-signed by default. Only the deployment owner can install
  and activate a replacement. The provider adapter carries out approved operations. External
  providers remain disabled in M4.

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
- Public signing and secure-send landings are neutral `/s` and `/v`. Only the fragment
  carries the invitation. The browser clears it before a user-initiated private POST.
  The room route remains `/r/<token>`. [Guest credential flow](signing.md#guest-credentials-and-evidence-privacy)
- A persistent agent panel and a command palette are available on every authenticated page.
- Server actions validate with Zod and call domain functions in `packages/core`; they never contain
  business rules.

## 13. Testing strategy

| Layer | Tooling | Gate |
| --- | --- | --- |
| Equity engine | Vitest with golden cases and property tests | 100% of golden cases |
| Domain logic | Vitest | Required for every task |
| Database | Local Supabase; policy tests per table and role; migration up tests | Required for every schema task |
| Agent | Mocked-model unit tests and mandatory offline `pnpm test:evals` gate | Opt-in [local provider evaluations](agent-evals.md#local-milestone-review) at milestone review |
| UI | Playwright flows per workspace against the demo company | Required for UI tasks |
| Data | `data/investors/tools/validate.py` | Required when data or schemas change |

## 14. Deployment

- The Compose deployment target runs the web app, worker and optionally the Supabase stack.
- The alternative runs the web app on Vercel, uses hosted Supabase and runs the worker on a
  separate container host.
- Signing requires a dedicated same-origin web broker and private signing processes. Compose
  can route them through its public HTTPS ingress. The hosted profile needs an ingress before
  Vercel to direct signing traffic to the broker and keep full-sized artifacts off Vercel's
  request path. Both profiles require a qualified direct PostgreSQL primary, Auth and logging
  profile, and separate certificate control and custody. Keep unqualified signing lanes disabled.
- Health endpoints expose fixed web and worker readiness. Structured logs omit document
  contents and secrets.

[Signing deployment and qualification](signing-deployment.md) ·
[Proposed decision 0072](decisions/0072-signing-deployment.md)
