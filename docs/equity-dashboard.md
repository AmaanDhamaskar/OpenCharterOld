# Equity dashboard

Open `/equity` from the authenticated workspace. The date filter accepts
`?asOf=YYYY-MM-DD`. It defaults to the current UTC date and includes all records
effective through the chosen day. Each request starts a fresh bound read for
the active company and session. Dates select a view of the posted ledger
revision. They carry no company, membership or approval authority.

The dashboard combines [the bound ledger and evidence read](equity-reading.md),
[cap table views](cap-table-views.md), deterministic ledger checks and
[completed financing evidence](completed-financings.md). A failed or incomplete
read withholds the entire result. An authorized empty ledger has its own
message. A complete read may have unresolved instruments, an incomplete
diluted total or unavailable supporting calculations. The page keeps known
engine values and their exact units, displays the applicable status and
withholds percentages the engine marks unavailable.

Instrument and corporate consent findings are independent. Transaction links
open the exact document and version in the Equity vault. The destination checks
current access again.

## Navigation

- **Records** gives Equity readers access to plans and grants, the workspace
  timeline, the Equity vault and OCF or CSV downloads.
- **Posting and access** gives administrators and Equity-scoped members paths
  to setup, OCF import, issuance and lifecycle changes. Administrators also
  have posting review and holder administration.
- **Financing scenarios** gives administrators and Equity-scoped members
  access to the simulator and its offline financing question. The simulator
  links to the private scenario library. Every Equity reader can open scenario
  sharing to get their own grant reference. Owners still request shares,
  administrators approve them, and recipients open an approved link delivered
  privately.

Plans and grants and the simulator carry the validated dashboard date. With
an invalid date the dashboard skips the ledger read and eligible links use
their default dates. Workflow links disable prefetch and contain no private
identifiers. Each destination checks current access and performs its own
reads. The dashboard never requests an export or posts to the ledger.

Signed-in company members can open **My holdings** from the Personal section
of the workspace navigation, including members without Equity scope. The
holder route checks the current session and mapping when opened. Both the
dashboard and the holder view recheck access on browser history restoration.

The Company record shows the current stock class authorizations from its own
bound Equity read. Its date is the current UTC date. A user with Record access
and without Equity access sees no class authorizations or links from that
section.

## Verification

The authenticated browser specs use fictional companies and a disposable
Supabase instance. They cover keyboard and compact navigation, administrator
and scoped access, a read-only recipient obtaining their grant reference, and
a holder without company-wide Equity access. The dashboard spec also checks
as-of amounts, exact evidence and scope withdrawal. Run these with
`pnpm test:e2e:auth dashboard.equity.spec.ts scenario-sharing.equity.spec.ts holder-view.equity.spec.ts workspace.spec.ts`.

This change uses the existing Next.js 16.4.6, React 19.3.1, server-only 0.0.1
and Zod 4.6.7 dependencies (MIT) and Playwright 1.65.1 (Apache-2.0). It adds
no configuration, dependencies, database schema or external APIs. Application
code remains AGPL-3.0-or-later.
