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

## Draft grant packets

Current company administrators can open **Review grant packet** from an
original award or direct restricted-stock grant at
`/equity/grants/packet/[rowId]`. The row ID identifies the posted issuance.
The server uses the caller's scoped session and a fresh bound ledger read.
The packet uses the current verified revision through the current UTC day.
The date picker can show a later posted grant, and its packet becomes
available on its issuance date in UTC. The packet shows the issuer, original
grantee, award type and quantity in the award's units, any recorded award
expiry, and individually checked instrument and consent versions. When award
terms have no recorded installments, the packet uses the grants view's
original award schedule with evidence through the current UTC day or the
award expiry, whichever comes first. Installments scheduled after expiry are
marked. For direct restricted stock with a calculated schedule and no recorded
installments, the packet shows the original lot’s dated tranches in shares
before subsequent stock movements. Contingent commencement appears as pending.
The recorded grant, vesting events and terms disclosures retain the exact OCF
records. A successor position cannot create a new packet. For restricted stock,
the recorded issuance is the source for a possible 83(b) review by counsel or a
tax adviser.

The proposed recipient comes from the posted stakeholder's single named
contact. For an individual, the recipient is the original holder. For an
institution, the recipient is its recorded named primary contact. Missing
or ambiguous contact information, an unavailable instrument or an
unavailable corporate consent leaves the packet as an incomplete draft.
The signature document is the exact instrument version. Other linked
versions supply evidence. Review any additional signer or document
requirements when creating the M4 envelope.

Confirming the draft review checks the same active administrator grant,
including its exact version, against the current ledger revision. The
server reassembles the packet and compares the versioned digest before
preparing the typed handoff. A changed party, exact decimal, document
version or evidence set requires another review. Declining is available
on a complete draft and does not change the record.

The handoff has an unavailable result in M2. A confirmation neither
records a signature approval nor creates, sends or signs an envelope.
The server contract carries the exact packet, action, recipient,
instrument version, consent and verified review binding. Exact retries
share the packet digest as their idempotency key. M4 must persist a
separate signature approval for the final envelope content and all
signers, recheck current authority and evidence, and enforce idempotency
before dispatch. A posting approval remains evidence of ledger entry.

The proposed [M4 Equity signing handoffs](signing-grants-handoff.md) attach
signed evidence to this original posted award and define the separate
pending-grant submission path. See [ADR 0060](decisions/0060-signing-grant-handoffs.md).

This route and internal adapter add no database changes, package exports,
dependencies or configuration. They use the dependencies listed above
and Node.js 24's platform SHA-256 implementation. Application code
remains AGPL-3.0-or-later.
