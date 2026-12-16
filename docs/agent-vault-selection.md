# Private agent vault selection

`createVaultSelection(env, grant, accessToken)` is an internal worker adapter
for the [vault answer skill](agent-vault-answers.md). Give it the original T02
interactive grant and the bearer from the actor's current session. Only a grant
with `read_vault` can create a selection. Pass the skill's scope and abort signal
to each selection method.

Each authorization snapshot verifies the non-anonymous bearer with Supabase Auth
and reads the actor's exact company and membership with the same bearer. The
membership query embeds the selected workspace's nonprivileged documents and
latest immutable version metadata under RLS. The projection binds membership
identity and its UTC version at microsecond precision and derives the original
run's T02 permission again. The workspace comes from each document row.

Version readiness comes from the scoped `get_document_extraction_status`
procedure. It must identify the exact company, document and current version and
report ready extracted text. The catalog supports PDF, DOCX and PPTX sources
processed by the existing extractor. The current vault schema has immutable
privilege and workspace scope and has no separate seal field. Sealed formats and
other unsupported representations are excluded. A future seal state on supported
documents needs an explicit authoritative check here before those sources can
be used. No selection reads page text, encrypted derivatives or audit payloads.

## T64 integration

- Use `checkAccess(scope, pages, signal)` for T24. It returns the live authority
  and exact document, version and page bindings in request order. It verifies
  up to eight pages from two documents, including the one-based page bounds
  from extraction status. Exact pages can be checked independently of search.
- Use `selectCandidates(scope, afterDocumentId, signal)` before ranking. Start
  with a null cursor. It checks the first two catalog rows in UUID order, using
  one additional metadata row to identify continuation. The cursor is the last
  document ID in the scanned window, including when that document was skipped.
  Only ready, current, authorized versions are returned as candidates. A skipped
  row or remaining window marks coverage partial. Supply the skill with the
  initial window and its partial status. Count the continuation and matched
  document IDs together within that window. Carry the cursor forward unchanged
  if an authorized caller chooses to continue through the live catalog.
- Wrap each T64 audited content operation with fresh selection checks for the
  same scope and exact version. Use `checkVersion(scope, { documentId, versionId },
  signal)` for text derivatives or `checkAccess(scope, [page], signal)` for an exact
  page. Verify the audited receipt and recheck before opening its content and
  before returning evidence. Keep the audit and immutable version binding in
  the existing [extraction reads](extraction-reads.md). An authorization snapshot
  ends with its database request, so a later request needs its own check.
  Propagate malformed replies and authority loss as unavailable.

The adapter uses the existing `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` worker settings.
The public key and actor bearer go to Auth and RLS metadata reads. Only the
scoped readiness RPC uses the service credential. Each call has a 25-second
ceiling, observes the actor's expiry and abort signal, and keeps upstream
diagnostics and source data out of errors. The adapter adds no configuration,
dependencies or licence changes. It uses Node.js 24, the existing
`@opencharter/core` package (AGPL-3.0-or-later) and Zod 4.6.7 (MIT).
