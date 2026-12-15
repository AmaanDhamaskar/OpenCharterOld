# Equity plan and grant review

Open **Equity plans and grants** at `/equity/grants`. Choose an as-of date to
review the current posted ledger revision through that date, inclusive. The
date defaults to the current UTC date. Reopening the same date can show a new
revision if additional dated records were posted.

Pool history shows reserve amendments, charges, explicit returns and split
adjustments with their closing available balances. A cancellation leaves the
plan charge in place until a recorded return. The history uses the share units
of each closing date. See [dated equity plans](equity-plans.md).

Each plan lists grants by original grantee. Each award position names its
holder as of the selected date and shows the remaining vested and unvested
rights and the quantities currently exercisable or releasable. A successor
position links to the dated transfer or cancellation and its available
evidence. Pending stock settlements identify the recipient at release and
the recorded settlement date.

The vesting disclosure shows recorded installments, cliff terms and dated
events, including acceleration. A contingent OCF v2 commencement appears as
pending. For awards with terms and no recorded
installments, it shows the engine’s schedule for the original award based on
vesting evidence through the selected date or expiry, whichever comes first.
Installments beyond expiry are marked in the schedule. Expired balances
reflect vesting through expiry. Dated remaining-rights balances include
adjustments and consumption. Each original restricted-stock grant has one card
with its historical vesting terms and balances before stock movements. See
[award vesting balances](award-vesting-balances.md).

Current restricted stock positions show each outstanding security once at the
selected date, with its holder, exact share balance and original grant IDs.
Position evidence includes its issuance, the movement that created it, any
recorded split in the current balance, and sources of unresolved allocations
or vesting. A position can contain shares from several grants or from stock
with no tracked grant origin. When the allocation is unresolved, the page
identifies possible sources. Vesting amounts appear when the replay resolves
them independently. See [stock restriction evidence](stock-vesting.md).

A valuation or possible restricted-stock follow-up comes from the dated
[ledger checks](ledger-checks.md) and names a reviewer. Open instrument or
consent links to review the exact available vault version. A missing link and
a version outside current access both appear as unavailable. The vault checks
current access again on navigation. The page uses the existing
[bound ledger and evidence reader](equity-reading.md#include-authorized-posted-evidence).

The page adds a read-only server route and an optional `asOf` query parameter
in `YYYY-MM-DD` form. There are no new dependencies, configuration keys,
database changes or public package exports. It uses the existing Next.js
16.4.6, React 19.3.1 and Zod 4.6.7 dependencies (MIT) and the pinned
[OCF schemas and licensing](decisions/0016-ocf-validation.md). Application
code remains AGPL-3.0-or-later.
