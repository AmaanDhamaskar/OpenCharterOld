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
current access again. Navigation to posting review is restricted to the live
administrator grant. Review, vault and download links disable prefetch. The
dashboard never requests an export or posts to the ledger.

The Company record shows the current stock class authorizations from its own
bound Equity read. Its date is the current UTC date. A user with Record access
and without Equity access sees no class authorizations or links from that
section.

The authenticated browser spec uses only fictional companies and a disposable
Supabase instance. It exercises the production route with an approved fixture,
including keyboard date navigation, compact dark layout, independent amounts,
an exact older evidence version and an Equity scope withdrawal. Run it with
`pnpm test:e2e:auth dashboard.equity.spec.ts`.

This change uses the existing Next.js 16.4.6, React 19.3.1, server-only 0.0.1
and Zod 4.6.7 dependencies (MIT) and Playwright 1.65.1 (Apache-2.0). It adds
no configuration, dependencies, database schema or external APIs. Application
code remains AGPL-3.0-or-later.
