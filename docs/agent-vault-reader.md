# Private agent vault evidence reader

Create `createVaultAnswerReaders(env, grant, accessToken, companyKeys)` in the
worker with the original interactive grant, the actor's current session bearer
and the configured company key wrapper. Pass a configured reader to the
[vault answer skill](agent-vault-answers.md) and pass the run's abort signal to
the skill.

The reader uses [vault selection](agent-vault-selection.md) before requesting
each audited search derivative or exact page. The
[extraction RPCs](extraction-reads.md) write each audit row in the request
transaction. The verified gateway commits that transaction before returning a
successful receipt. The reader checks the receipt's company, document, version
and applicable derivative before opening any envelope. On successful audited
replies it accepts an absent `Preference-Applied` header or a single
`tx=commit` value. Rollback, duplicate or conflicting values and response
trailers fail the read before any associated key unwrap. The reader rechecks
live authority and the selected version before decryption and again before
returning evidence. The existing term review projection verifies
page text, original proposals and recorded human decisions. Privileged sources
and formats outside the current extractor's allowlist are excluded. Any future
seal field on an extractable version needs an authoritative exclusion in
selection before that source can be used.

Search ranks the initial two-document selection window with the
[offline ranker](vault-ranking.md). It preserves passage and snippet locations,
takes at most eight ranked hits and reports partial coverage when selection
skips material, the continuation is present, a segment exceeds the passage
limit or there are additional hits. If an audited read fails, a version advances
or authority changes, the skill withholds evidence. The skill checks each
search snippet against its independently audited page before returning
citations. Queries, plaintext and envelopes stay out of logs and session
persistence. The reader does not call a model.

## Deployment and verification

Keep `AGENT_VAULT_COMMIT_ONLY_GATEWAY` unset until you verify the gateway the
worker will use. Set the effective `db-tx-end` to `commit` on every PostgREST
instance that can serve that endpoint. Use `PGRST_DB_TX_END=commit` when configuring
it through the environment. Commit-only mode commits successful RPC transactions
and ignores client overrides. [PostgREST transaction settings](https://docs.postgrest.org/en/stable/references/configuration.html#db-tx-end)

On an isolated deployment with the same gateway and routing configuration,
verify the behavior through the same service-role RPC path the worker will use.
Use a synthetic company, an authorized synthetic actor and a current,
nonprivileged extracted document. For each audited call below, make one
ordinary request and one with `Prefer: tx=rollback`.

| RPC | Purpose | Material |
| --- | --- | --- |
| `read_document_extraction_derivative` | `search` | `text` |
| `read_document_extraction_derivative` | `review` | `text` |
| `read_document_extraction_derivative` | `review` | `suggestions` |
| `read_document_term_decisions` | `review` | `decisions` |

The first three calls take the purpose and material as `p_purpose` and
`p_derivative`. The decisions RPC sets them itself. Each request must succeed,
and the gateway must ignore the rollback preference. Before each request and
after its response, use an independent database session to count
`public.audit_log` rows with action `vault.document.read` for the exact company,
actor (`created_by`), document (`resource_id`), version
(`details.document_version_id`), purpose and material. Require exactly one
additional matching row for each response. Keep credentials and receipt
contents out of output. [Gateway verification for scenario shares](scenario-security.md#deployment-and-verification)

The hosted suite runs this check through `pnpm test:e2e:auth` after the
disposable gateway is ready and before the browser starts. The launcher creates
a synthetic ready document and checks all eight reads using independent
database connections. A trigger scoped to that document then suppresses audit
inserts so the suite can verify that each request fails without returning a
receipt. The suite also checks that the reader stays disabled when verification
is absent or malformed. Checks have bounded timeouts and use the existing
Node.js runner and workspace code without extra dependencies.

After verifying each serving instance, set the worker's
`AGENT_VAULT_COMMIT_ONLY_GATEWAY` to the exact value of
`NEXT_PUBLIC_SUPABASE_URL` and restart the worker. This setting records an
operator's verification for that gateway. The reader is unavailable if the
setting is absent or differs from the configured URL. Clear the setting and
restart before changing gateway routing or transaction settings. Repeat the
verification before re-enabling the reader.

The reader reuses worker settings `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and the existing
`APP_ENCRYPTION_KEY` setup for the injected key wrapper. It uses Node.js 24,
OpenCharter worker, agent, core and signing code (AGPL-3.0-or-later) and the
existing Zod 4.6.7 dependency (MIT).
