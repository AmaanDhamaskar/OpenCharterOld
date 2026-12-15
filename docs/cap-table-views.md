# Cap table views

Import `CapTableViews` from `apps/web/components/equity/cap-table` into a Next.js
Server Component. Pass the successful `buildCapTable` value from
`@opencharter/equity/server`. For an authorized request with an unavailable
calculation, pass `null` to show a generic message. The component renders only
the supplied result.

T35 owns the protected dashboard route, date control, fresh company and Equity
access checks, the T80 complete ledger read, T73 evidence checks and links,
financings, company record, navigation and browser verification. T35 should
withhold the table on a denied or incomplete read and supply the result only
after those boundary checks. An authorized, complete read can still produce an
incomplete calculation and render its known amounts. Failed engine results
stay on the server. See [the cap table API](cap-table.md) and the
[dashboard task](tasks/M2/M2-T35-equity-dashboard.md).

- Gross issued and outstanding rows show native shares. Each holder and class
  pairing uses that class’s total for the selected view. Cross-class native
  totals combine share counts, which have no company-wide ownership percentage.
- As-converted and fully diluted rows show exact share equivalents with their
  reporting class. Each percentage uses the whole view’s equivalent total.
  An incomplete view shows its known amounts, unavailable total and withheld
  percentages. If a holder or class subtotal is unavailable, the row shows
  each known position’s exact amount and reporting class. An empty result
  can show zero without a reporting class.
- Available plan reserves have no holder. Unresolved positions show known
  native shares when present. Unpriced convertibles show outstanding principal
  in its recorded currency and contribute no assumed shares.
- Each holder and stock class displays its name and stable identifier. Names
  use Unicode NFC, with leading and trailing whitespace trimmed and internal
  whitespace collapsed to single spaces. Blank names show “Unnamed holder”
  or “Unnamed stock class.” Synthetic group labels such as “Available plan
  reserve” have no record identifier.
- Identifiers appear as left-to-right plain text. Literal backslashes display
  as `\\`. Whitespace, non-ASCII characters and controls display as
  lowercase `\uXXXX` escapes for each UTF-16 code unit. For example, a
  space displays as `\u0020`. This preserves the original ID, including
  differences in Unicode composition. React escapes dynamic text.

The HTML includes the labels, quantities, instrument references and status
text required by the tables. The full result, OCF records, financing
details and raw diagnostics stay in the Server Component. Numeric text
uses the engine’s supplied strings, including fractions. Decorative bars
use SVG coordinates and stylesheet colors so they work with the production
Content Security Policy. Long ratios remain available as text.

Tables use native captions, column, row and row-group headers, and total
footers. Each scroll region is keyboard-focusable and has a visible outline.
The first column stays visible during horizontal scrolling. Shared theme
tokens supply solid surfaces and readable text in both themes. Fully written
percentages provide the text equivalent for each bar.

The components use the existing React, Next.js, CSS Modules and
`server-only` dependency. The render tests exercise the real equity engine
with fictional fixtures. This change adds no configuration, dependencies
or licence obligations. The application code is AGPL-3.0-or-later.
