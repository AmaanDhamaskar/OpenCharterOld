# Point-in-time vault history

T58 loads `public.events` with the verified caller's authenticated session and current workspace
access. Select `id, company_id, kind, workspace_scope, privileged, created_at, created_by, payload`
and filter by the exact `company_id`, one authorized `workspace_scope`, and `kind` in
`vaultHistoryEventKinds`. Filter by `privileged = false` unless the caller requests an authorized
Legal history and currently satisfies the privileged-role check for admin or counsel. Request UTC
from PostgREST with `Prefer: timezone=UTC` and preserve every fractional digit. Query through the
inclusive cutoff in ascending `(created_at, id)` order. Use a consistent, bounded read and reject a
truncated result. [Vault access and event contract](decisions/0007-record-vault.md)

Call `replayVaultHistory({ companyId, workspaceScope, cutoff, events, includePrivileged })` from
`@opencharter/core` with that projection. Derive the tenant, scope and privilege option from current
server-side authorization. Privileged Legal rows are excluded by default, and the privilege option
is available only for a Legal history. Cross-tenant and cross-scope rows cause a fixed error. The
cutoff and event times require seconds, a `Z` or `+00:00` suffix, and up to six fractional digits.
The replay also validates authorized rows supplied after the cutoff.

`timeline` preserves the actor, event time, before and after states, and exact source IDs. It orders
events by instant with the event UUID as the tie-breaker. Each document has its catalog state at the
cutoff and a list of version receipts in version order. The catalog state includes the head
receipt, title, folder, workspace scope, privilege, metadata revision and tags. Creation and append
events written before T24 omit tags and revision. Replay fills those snapshots with empty tags and
revision one. A legacy append shares the receipt's exact timestamp. Both snapshots on an append use
the same format. Once a document has a T24 catalog event, its later catalog events must include tags
and revision. Each document's catalog event times advance strictly. A T24 append must be recorded at
the later of the new version's receipt time and one microsecond after the preceding catalog event
for that document. This rule applies to the first current-format append of a legacy document and to
appends after metadata edits. Replay checks the exact instant and preserves the stored timestamps.
Metadata edits retain the exact head version, increment the revision, and preserve the before and
after tags. The result includes documents in creation order.

Each version carries its extraction publication event when available and the human decision events
through the cutoff. `vault.document.extraction_completed` records publication status, page and
proposal counts, text status, and whether an Office PDF derivative was stored. It conveys no human
review decision. `vault.document.term_decided` records the decision UUID, `confirm`, `correct` or
`dismiss`, and the zero-based proposal index for the exact version. A later version leaves that
source and decision intact. The decision writer checks the version head under the document lock.
Publication and decision events use the database wall clock, which can record their timestamps
out of causal order after a correction. Replay validates the exact source chain and uses the stored
event times for timeline order and the cutoff. Each included publication requires its source catalog
event at or before the cutoff, and each included decision requires its publication at or before the
cutoff. Replay rejects an incomplete selection even when the supplied stream includes the required
event after the cutoff. T58 reports the selection as unavailable to T22.
[Decision provenance](term-decisions.md)

The helper cannot infer an entirely absent document, a missing final catalog event, or an
unreferenced missing publication or decision. T58 must check completeness when loading the stream.
T22 displays the selection and verifies current access to the exact tenant, document and version
before showing any source link.
For a decision link, also verify the decision ID and proposal index under the current authorized
read path. Use audited reads for original files, extraction evidence or decision content. The replay
accepts only the event fields listed above and returns metadata and locators, with no keys, digests,
ciphertext, document bodies, quotes or reviewed values. [Audited read contract](extraction-reads.md)

The API uses the existing Zod 4.6.7 dependency (MIT) and requires no runtime configuration.
