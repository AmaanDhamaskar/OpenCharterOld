# Equity review reads in the web app

Use `apps/web/lib/equity/review-reads.ts` from Node.js server code. The client
calls the three authenticated [Equity review reads](equity-review-data.md) using
the exact verified caller bearer. It checks the selected company and actor
against the live session and verifies the current administrator grant through
the company- and actor-scoped memberships query. It repeats those checks before
returning data and requires the same bearer, grant ID and full grant timestamp.
Each database read has its own statement snapshot.

- `readPendingEquityPage` takes `company_id`, `actor_id` and the expected ledger
  revision as `expected_revision`. Supply the current revision as a decimal string,
  including `"0"` for the initial ledger. The default limit is 25 and the maximum
  is 50. On continuation, pass the verified `nextCursor` as `before` together with
  the same revision and the prior page's `membership_id` and
  `membership_updated_at` under `grant`. An initial page can omit `grant` to
  use the current administrator grant. Keep canonical UTC timestamps as strings
  so microseconds and same-time request ID ordering survive pagination.
- `readPendingEquityProposal` takes the page's five identity fields under
  `identity` and the exact selected summary under `summary`. It verifies the
  complete proposal against the summary and recomputes both digests using the
  [Node.js review contracts](equity-review-data.md#verify-a-full-proposal).
  Evidence consists of transaction, kind, document and version identifiers.
  Retrieve content through authorized vault reads and display any missing
  instrument or consent separately.
- `recoverEquityDecision` takes the original attempt's company, actor, grant,
  revision, intent, request ID, review digest and decision choice. Include the
  decision ID when already known. The result has `status: "historical"` and a
  verified `receipt`. The original revision still applies after the ledger
  advances. Historical recovery establishes only the recorded choice. An
  uncertain outcome remains unconfirmed through denial, timeout or cancellation.
  Authority to execute requires a separate, current authorization.

All three entry points accept an optional cancellation signal and share a
10-second deadline across session verification, transport, parsing and authority
rechecks. They check the monotonic deadline before each network dispatch,
including Auth and selected-company requests, and after response verification.
They use POST with fixed RPC paths and request bodies. The Node.js
Data API transport bypasses the framework cache, sends no-store and no-cache
directives, and rejects redirects, partial responses and bodies over the
contract limits. The limits are 48 KiB for a page, 10,616,832 bytes for detail,
2 KiB for a receipt and 8 KiB for a grant lookup. Public errors use fixed messages.
A pending read with HTTP 500 and PostgREST code `P0002` returns `changed` after
validation of its error envelope within 2 KiB. Reload the ledger and review queue
before selecting a proposal again. A missing RPC or unrelated server failure
returns `unavailable` for pending reads.

The server-only `openEquityReviewAuthority` helper in `review-access.ts` gives
trusted callers the active grant and exact bearer, and can require an already
reviewed grant. Keep credentials server-side. Supply the operation's abort signal
and monotonic deadline check, and use the returned recheck to confirm the same
session and grant. Decision capture also requires fresh pending detail and an
explicit human choice.

These reads reuse the existing Supabase origin and public API key configuration
and session cookies. They add no runtime configuration or dependencies. They use
the existing Node.js 24 transport, Zod 4.6.7 (MIT), and
`@opencharter/equity` workspace version 0.0.0 (AGPL-3.0-or-later).
