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
  messages that omit source content, response values and parser diagnostics.

A proposal contains `field`, `value`, and `source`. The source contains `page`, `quote`, `start`,
and `end`. Offsets are zero-based and half-open in UTF-16 code units within that page, so
`text.slice(start, end) === quote`. Proposals are sorted by location. Repeated values at distinct
locations keep their own citations. Duplicate field-and-span pairs in an adapter response collapse
to one. Within each JSON object, decoded member names must be unique, including names written
with Unicode escapes. Member order, standard JSON whitespace and string escapes are allowed.
The validator checks the citation and normalized value. A reviewer still decides whether the
cited text expresses the proposed field.

Party names and clause values copy the cited text. The label scanner splits those fields on CR,
LF, form feed, and Unicode line or paragraph separators. Vertical tab (U+000B) and next line
(U+0085) also delimit date and money labels and values. Calendar dates accept `YYYY-MM-DD` or a full
English month name followed by a one- or two-digit day, comma, and four-digit year, as in
`February 29, 2024`. Month names are case-insensitive. Dates must be valid, with a nonzero year,
and return `YYYY-MM-DD`. Money accepts an uppercase currency code (USD,
EUR, GBP, CAD, AUD or JPY) followed by a decimal. An ASCII minus sign may immediately precede
the digits. Calendar and money quotes use ASCII digits and separate words and numbers with
spaces or tabs. Money supports up to 24 integer digits with optional Western comma grouping and
up to 12 fractional digits after a decimal point. The value retains the currency code and all
decimal digits while removing grouping commas.

All three entry points require complete, standalone amounts and dates. A numeric continuation can
cross a space or a line break, including when a grouping comma or decimal point is on either side
of the break. Range connectors include dashes, `~`, `to`, `through`, `until`, `up to`, and
`between … and`. At each endpoint next to a word connector, the checker allows whitespace and
one optional comma on the connector side. This includes the comma before `and` in
`between February 29, 2024, and March 1, 2024`. The word connectors can also include
`including` or `and including`, with optional commas around the added words. For example,
`February 29, 2024, through, and including, March 1, 2024` is a range. These separators can wrap
across lines. A zero-width space (U+200B) also separates an endpoint from a connector, as in
`250 million dollars` followed by U+200B and `and` in a `between … and` range. Connector words,
currency markers, scale words, month names and sign words may also contain internal U+200B.
Both interpretations can apply in the same expression, as when U+200B occurs inside `dollars`
and separates it from `and`. The checker excludes either endpoint when its counterpart looks
numeric. Date counterparts can include bare days,
numeric dates, and full or abbreviated English month names with a day or year. This includes
hyphenated forms such as `29-Feb` and `Mar-1` and years with a straight or curly apostrophe such as
`Feb ’24`. A one- or two-digit dotted day can precede a month name and a four-digit or
apostrophe-prefixed two-digit year, as in `1. March 2024` or `1. Mar. ’24`. Spaces, line breaks
or U+200B can split digits or separate the day or month from its period. For example, `2024-02-2`
followed by `9` on the next line still counts as a counterpart. A wrapped day, month period or
year can also complete a dotted date before the checker considers whether the line is an ordinal
bullet.
Monetary counterparts can include currency symbols, currency codes, signs, parentheses, and
written or abbreviated scales, including `250-million`. The boundary checker recognizes Unicode
dash punctuation and the sign symbols `−`, `+`, `±`, `∓`, `⁺`, `⁻`, `₊`, `₋`, `﹢`, and `＋` in
counterparts. An em dash (`—`) or horizontal bar (`―`) can still mark prose before a standalone
amount. The four word signs can precede a currency marker or number, or follow a currency marker
with a separator on each side. For example, `minus USD 250.00` and `＋250` can complete either
side of a range. A symbol sign can follow the quantity, scale, or currency marker at the end of a
counterpart, including on either side of a closing accounting parenthesis. The sign can be attached
or separated by whitespace, a line break, or invisible formatting. For example, both quantities in
`between USD 250.00 −, and USD 125.00` are range endpoints.
The six quote codes and CHF are
case-insensitive in boundary checks. The quantity can end with a complete
currency name (`dollar`, `euro`, `pound`, their plurals, or `yen`, case-insensitively), with or
without a preceding scale. Whitespace and a single optional dash can separate the name from the
number or scale. For example, `250 million-dollar` and `250 million dollars` both count as range
counterparts. A leading decimal point can be separated from its digits by whitespace or a line
break. The same counterpart forms apply on both sides of a range and can fall outside the accepted
quote formats.

For monetary citations, the boundary check also rejects external signs, accounting parentheses,
and known scale suffixes. The words `plus`, `minus`, `positive` and `negative` immediately before
a monetary quote count as external signs, case-insensitively and across internal invisible
formatting. The symbol signs listed above count as external signs after an amount, even across
spaces, line breaks, or invisible formatting. With an intervening separator, a dash or minus
counts as a sign at the end of the page or before `.` `,` `;` `:` `!` `?` or `)`. A dash
introducing prose can still start a bullet, including when the prose wraps to the next line.
The numbered bullet rules below also apply after sentence periods.
A scale can follow the number directly, across whitespace, or after a single dash (including
Unicode dashes and the minus sign). Whitespace and line breaks are allowed
on either side of the dash, so `USD 125.00` followed by `-million` on the next line is incomplete.
A scale ends before a visible separator or a character other than a Unicode letter, mark, number,
or underscore, or at the end of the text. U+200B alone also marks a boundary when a supported
currency qualifier or connector follows. A formatting mark inside a prose word such as
`Milestones` leaves the word intact. A scale can also end immediately before a currency marker,
as in `MUSD` or `KUS$`. The marker is one of the six quote codes or CHF (case-insensitive, with
the same word boundary after the code), or a Unicode currency symbol with zero to three ASCII
letters attached before it. An attached symbol and its prefix may have U+200B between them. For example,
`Make $250` starts with a prose word. In a range counterpart, whitespace may separate a currency
symbol from its prefix at a token boundary, as in `250 M US $`.

A separate line starting with `1.` or `1)` and a prose word can be a numbered bullet. An opening
quote or bracket can follow the marker directly. The prose may wrap to the next line after the
marker or after opening punctuation. A sentence period before the ordinal can follow the scalar
on the same line or on a line of its own. Digits after the marker continue to look numeric, as in
`2.50` or `2. 50`. After a date, an adjacent dotted
day with a month and year counts as an endpoint, including after a line-leading dash. A month
name can still begin ordinal prose, as in `– 2. May be renewed by written consent.` The period
may be separated from the ordinal digits after a date. A dash
followed by prose like `- Including USD 250.00 in the travel budget requires written approval.` can
start a separate bullet. After a line-leading dash, the same scale check applies if the bullet
text starts on that line or wraps onto the next line. A scale prefix joined to a letter by a dash
or ampersand without visible whitespace can begin prose, as in `- T-shirts` and `- M&A transactions`.
The checker keeps the scale when the joined text starts with the currency marker defined above,
a complete three-letter uppercase ASCII code, or a complete currency name (`dollar`, `euro`,
`pound`, their plurals, or `yen`, case-insensitively). Both the code and the name end at the same word boundary
described above. For example, `- M-EUR`, `- million-chf`, and `- million-dollar` can continue a
wrapped amount.
A line-leading dash followed by an integer and prose can also be a bullet. The integer may wrap
after the dash. The prose starts after a space or dash on the integer's line, as in
`- 30-day notice`, `- 30-DAY NOTICE`, `- 30 (May be renewed.)`, and `- 30 “USD” is the reporting currency.`
An unquoted currency marker, currency name, or complete scale after that integer signals a monetary
endpoint. The same scale compound rule applies there. Another three-letter uppercase ASCII token
counts as a code here when spaces separate it from the integer and the line ends after optional
sign, sentence punctuation, and inline whitespace. Inline separators can appear before or between
punctuation marks. Thus `- 30 CHF`, `- 30 NOK .`, and `- 30‑million` look like endpoints, and
`- 30 DAY NOTICE` looks like prose. Unquoted month names after the integer can signal a date
endpoint. A dash with a bare number, full date, or currency amount can continue a range across a
line break.

An ordinary `and` between values needs an opening `between` to signal a range when the first
endpoint fits in the inspection window. A clipped numeric endpoint can still trigger the range
check when `between` could be outside the window. Prose such as `to settle the invoice` does not
provide a numeric counterpart. The checker uses adjacent text and cannot infer sentence meaning.
A line that begins with a dash and a standalone scale token or a currency-like compound can look
like a suffix. A line ending with an isolated uppercase three-letter word after a dash and a
space-separated integer can look like a monetary endpoint. A line-leading ordinal followed by
prose can resemble wrapped digits with sentence punctuation. A range-like connector next to two
endpoint-like expressions can look like a range in independent clauses.

The boundary checker scans each relevant page once. It folds each separator run to a line break
if present, an ordinary space if the run contains other whitespace, or U+200B if the run contains
only zero-width spaces. It skips other Unicode default-ignorable characters, including the word
joiner (U+2060) inside a token. A fixed set of token spellings can consume the folded U+200B
between their characters while the surrounding grammar can still consume it as whitespace. Each
candidate inspects up to 256 UTF-16 units on each side in that view. Quote validation and
citations use the original page text, with its original UTF-16 offsets and exact decimal digits.

Limits are 256 pages, 65,536 UTF-16 units per page, and 1,048,576 UTF-16 units per document. All
entry points check page sizes before scanning boundaries or calling an adapter. Each quote and
value has a 512 UTF-16 unit limit. A supplementary character takes two units. The offline path
returns up to 128 proposals, and the adapter validator rejects responses above 128 entries or
262,144 UTF-16 units. The validator scans for duplicate member names within the size limit and
allows up to three nested containers, matching the batch array, proposal object and source object.
Future adapters should enforce the response limit while reading the response.

The job supplies company, access, document and version identity. Persist the original value and
citation with that trusted version when adding the confirmation flow. Encode all returned strings
as plain text in the viewer. A person with authority must review and confirm a proposal before a
record changes. The confirmation flow owns storage and the REC-6 event with actor, time, source
version, and before and after values. See [decision 0007](decisions/0007-record-vault.md).

The worker reuses the workspace pin of Zod 4.6.7 (MIT) for boundary validation. The module requires
no configuration.
