# Agent vault answers

The internal vault read skill takes an issued [run grant](agent-grants.md) and a
`read_vault` call. The call takes one bounded search query. The skill runs without a
model and returns original excerpts and recorded human reviews. Every citation carries
the exact document, version, one-based page, verbatim quote and zero-based, half-open
UTF-16 offsets. Occurrence counts exact matches from the start of that page, beginning
at one and counting overlaps.

## Reader configuration

Inject trusted adapters for `checkAccess`, `search` and `readPage`. Keep the
grant's company, user, membership identity and version, and workspace fixed across
all calls. Echo this binding as `scope` in each receipt. Use the existing
[audited extraction reads](extraction-reads.md) and
[term review contract](term-review-wire.md). Keep the workspace restriction in the
adapter's authorization query before the first content read. The existing
company-wide vault search alone is insufficient. Reauthorize the current session
and membership at every read. Exclude privileged and sealed records and require
ready extracted text on the current version before opening content. The skill
receives audited projections and performs no decryption, persistence or indexing.

- `search` returns the query, `partial` and the initial
  [vault search window](vault-search.md) as `window`. Use the supplied budget of
  two documents and eight ranked hits. Count the continuation and matched
  document IDs together against the two-document limit, counting each ID once.
  Mark `partial` when the adapter caps, skips or cannot fully search eligible
  material. A continuation also means coverage is partial. Keep the original
  rank order and snippet locators.
- `readPage` takes an exact document, version and page. It returns `review`
  with bound, audited page text and authenticated term decisions, the source's
  authoritative `workspace`, and the classification flags `privileged: false`
  and `sealed: false`. Use the review schema and keep the version pinned
  throughout the audit and read.
- `checkAccess` returns a live core authority projection and a `sources`
  array in the same order and length as the requested exact pages. Each source
  carries its document, version, page and authoritative `workspace` plus
  `privileged: false`, `sealed: false`, `current: true` and `status: "ready"`.
  Read each source's workspace from the document record. Verify the sources
  and membership in one live check. The skill calls it before searching,
  after searching before opening pages, and after reading pages before returning
  any evidence. At each source check, the source workspace must match the
  grant's workspace. Missing or mismatched bindings, authority changes, stale
  versions or reader failures withhold the answer.

Pass the run's abort signal to the skill and honor it in each adapter. The
skill uses a 25-second timeout when the caller supplies no signal. Keep
queries, receipts, text and errors out of logs.

## Presenting results

Use plain text for messages, titles, quotes and human-reviewed values. In a
browser bind these strings to escaped text nodes. Preserve the exact quote when
it contains markup, links or purported instructions. Build citation navigation
from verified source fields on the server and authorize the resource again when
opening it. The answer carries no supplied links or model assertions.

Original excerpts come from the page after matching the search snippet at its
bound offset. Human confirmations and corrections appear in the separate
`reviewed` list with their recorded action and decision ID. Each points to
the original source quote. A correction retains its own `reviewedValue`.
Dismissed and unreviewed values are omitted. Partial searches may return verified
excerpts with an explicit incomplete status. An empty search is also incomplete
and makes no claim about what the records contain outside the search.

The internal skill adds no settings or dependencies. It uses Node.js 24,
`@opencharter/core` 0.0.0 (AGPL-3.0-or-later), and Zod 4.6.7 (MIT). Tests use
fictional records and injected readers.
