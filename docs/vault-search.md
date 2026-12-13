# Vault search worker contract

Send `search` through the [private vault transport](worker-vault.md). Use
`vaultSearchRequestSchema` and `vaultSearchResponseSchema` from `@opencharter/core` at both
ends. Send `{ query, afterDocumentId? }`. A query contains at least one Unicode word and
at most 512 UTF-16 code units. Omit the cursor or send `null` for the first request.

The response is `{ companyId, userId, afterDocumentId, nextAfterDocumentId, results }`.
The binding helper `matchesVaultSearchResponse` checks the verified tenant, actor and
requested cursor. Each result is `{ title, source, snippet, snippetStart, score }`.
The source contains exact `documentId` and `versionId` UUIDs, a one-based `page`, and
zero-based, half-open UTF-16 `start` and `end` offsets within that page. The snippet is
an original slice of up to 128 UTF-16 units within the passage, starting at `snippetStart`.
It gives context around the first lexical match or previews the start of a semantic-only
passage. Render it and the title as plain text with normal escaping. The web server
resolves workspace links through RLS using the exact IDs and opens the cited version and
page. Keep queries, results and cursor traversal out of logs and telemetry.

Each request covers up to two eligible document IDs in ascending UUID order. Pass back
`nextAfterDocumentId` with the same query until it is `null`. An empty results array
can have a continuation. It means the current window had no visible matches. Restart
from `null` when changing the query. The cursor addresses a live eligible set. Newly
eligible documents before the cursor can appear on a restart. Ranking is complete
within each window, and scores are comparable across windows. To combine loaded
windows, sort their combined results with `compareVaultSearchResults`. Later windows
can contain higher scores than earlier windows.

The [search RPCs](extraction-reads.md) choose current, ready text sources under live
tenant, scope and privilege checks. Each candidate is checked again for the same
version and audited by PostgreSQL before the worker can open its text. The worker skips
an exact candidate that became inaccessible and keeps the continuation. An expired
or revoked session or membership fails through the vault transport. An invalid query
returns 400, and malformed receipts, failed audits or invalid authenticated pages return
an empty 503 response. No proposals, decisions or other derivatives enter search.

The existing [offline ranker](vault-ranking.md) runs on batches of up to 128 passages.
A document has at most 256 pages and 1 Mi UTF-16 units under the extraction contract.
Ranking covers the selected documents using word-aligned passages of up to 2,048 units
with short overlaps where they fit. Overlapping passages can cite overlapping text.
Very long single segments exceed the ranker's input size and are treated as units
without searchable words. Concept matches require their words to fit together inside a
passage. The worker merges all matching passages inside the window without a top-k
cutoff, bounded by 4,608 results and the existing 12 MiB response ceiling including
JSON escaping. It reads at most two encrypted text derivatives per request, retains
only bounded batches and snippets for ranking, and uses the existing 25-second worker
deadline. The method scans authorized text per request and is suitable for small vaults.

The query scores retain T30's lexical and four-concept offline semantic method. T30's
fictional evaluation reports mean reciprocal rank of 1.0 for its four paraphrases
versus 0.0 for lexical scoring alone. The worker integration tests also check a
semantic-only paraphrase and merged ordering across batches of authenticated pages.

Search uses the existing vault configuration and Node.js 24 runtime. The existing
`@opencharter/core` and `@opencharter/signing` 0.0.0 packages are AGPL-3.0-or-later, and
Zod 4.6.7 is MIT. Search adds no settings, dependencies or provider calls.
