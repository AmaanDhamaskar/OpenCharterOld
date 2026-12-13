# Worker term proposals

Import from `apps/worker/src/documents/proposals.ts`. Each entry point takes page text from a
single authorized, nonprivileged, immutable version. Pass `[{ page, text }]` with unique positive
page numbers. Gaps in numbering are allowed. Keep the original text, including line breaks and
Unicode, when resolving highlights.

- `extractTermProposals(pages)` looks for explicit, case-insensitive `Label: value` lines. It
  supports demo instruments and agreements with labels such as Company, Investor, Supplier,
  Effective Date, Purchase Amount, Governing Law, Notice Period, and Valuation Cap. It skips
  unsupported labels and missing or malformed values.
- `proposeTermsWithModel(pages, model)` calls an injected adapter once for a document with text.
  The adapter receives frozen pages tagged `untrusted-document` and the fixed
  `TERM_PROPOSAL_FIELDS` list. Future adapters must keep source text in the model's data section,
  supply no tools, and enforce job deadlines and provider budgets. M1 uses the deterministic path
  and test adapters.
- `validateTermProposals(pages, response)` validates an adapter's serialized JSON array using
  the same checks. Any invalid entry rejects the batch. Input and adapter failures use fixed
  messages that omit source content.

A proposal contains `field`, `value`, and `source`. The source contains `page`, `quote`, `start`,
and `end`. Offsets are zero-based and half-open in UTF-16 code units within that page, so
`text.slice(start, end) === quote`. Proposals are sorted by location. Repeated values at distinct
locations keep their own citations. Duplicate field-and-span pairs in an adapter response collapse
to one. The validator checks the citation and normalized value. A reviewer still decides whether
the cited text expresses the proposed field.

Party names and clause values copy the cited text. Calendar dates accept ISO dates or an English
month name followed by day and four-digit year. They return `YYYY-MM-DD`. Numeric dates with
slashes are ambiguous. Money accepts a supported currency code (USD, EUR, GBP, CAD, AUD or JPY)
followed by an optionally negative decimal with Western comma grouping and a decimal point. It
supports up to 24 integer and 12 fractional digits. The value retains the currency code and all
decimal digits while removing grouping commas.

All three entry points require complete, standalone amounts and dates. A numeric continuation can
cross a space or a line break, including when a grouping comma or decimal point is on either side
of the break. Range connectors include dashes, `~`, `to`, `through`, `until`, `up to`, their inclusive
forms with `including` or `and including`, and `between … and`. Either endpoint is excluded when
the other side looks numeric, even when it uses an abbreviated day or month/day, a currency symbol,
or a written scale. Unsupported forms such as signs outside the decimal, accounting parentheses,
and written or abbreviated monetary scales are skipped.

A separate line starting with `1.` or `1)` and prose can be a numbered bullet. A line-leading dash
followed by an integer and prose can also be a bullet. An immediate monetary scale, currency code,
or month name after that integer is treated as part of a possible endpoint. A dash with a bare
number, full date, or currency amount can continue a range across a line break.

The boundary checker scans each relevant page once to ignore Unicode default-ignorable characters
and fold whitespace runs to a space or a line break. Each candidate then inspects up to 256 UTF-16
units on each side in that view. Quote validation and citations use the original page text, with
its original UTF-16 offsets and exact decimal digits.

Limits are 256 pages, 65,536 UTF-16 units per page, and 1,048,576 per document. Each quote and
value has a 512-unit limit. The offline path returns up to 128 proposals, and the adapter validator
rejects responses above 128 entries or 262,144 UTF-16 units. Future adapters should enforce the
response limit while reading the response.

The job supplies company, access, document and version identity. Persist the original value and
citation with that trusted version when adding the confirmation flow. Encode all returned strings
as plain text in the viewer. A person with authority must review and confirm a proposal before a
record changes. The confirmation flow owns storage and the REC-6 event with actor, time, source
version, and before and after values. See [decision 0007](decisions/0007-record-vault.md).

The worker reuses the workspace pin of Zod 4.6.7 (MIT) for boundary validation. The module requires
no configuration.
