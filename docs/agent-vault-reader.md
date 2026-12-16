# Private agent vault evidence reader

Create `createVaultAnswerReaders(env, grant, accessToken, companyKeys)` in the
worker with the original interactive grant, the actor's current session bearer
and the configured company key wrapper. Pass a configured reader to the
[vault answer skill](agent-vault-answers.md) and pass the run's abort signal to
the skill.

The reader uses [vault selection](agent-vault-selection.md) before requesting
each audited search derivative or exact page. A successful
[extraction RPC](extraction-reads.md) receipt binds the company, document,
version and applicable derivative before the reader opens any envelope. The
RPC commits its audit before releasing the receipt. The reader rechecks live
authority and the selected version after those RPCs, before decryption and
again before returning evidence. The existing term review projection verifies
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

The reader reuses worker settings `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and the existing
`APP_ENCRYPTION_KEY` setup for the injected key wrapper. It adds no settings
or dependencies. It uses Node.js 24, OpenCharter worker, agent, core and signing
code (AGPL-3.0-or-later) and the existing Zod 4.6.7 dependency (MIT).
