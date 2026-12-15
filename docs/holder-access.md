# Holder access

The internal `createSupabaseHolderProjection(env)` factory in
`apps/worker/src/holder-replay/projection.ts` reads one verified holder's
positions. Pass the same trusted company, actor, grant UUID and exact grant
timestamp as the [worker replay reader](holder-replay-reader.md), the original
caller bearer, an explicit inclusive civil date in `YYYY-MM-DD` form, and the
request's optional abort signal. The T81 lookup uses the authenticated actor
as the recipient for every role, including admins and members without Equity
scope. The caller cannot supply a holder, mapping or security ID.

T99 verifies the current session and reads the complete bound revision through
[T96](holder-replay.md). The projection runs [T20](cap-table.md) privately and
returns only the bound stakeholder's OCF ID, cutoff and own positions:

- Outstanding stock with native class and share amounts. Tracked stock vesting
  provides the exact vested and unvested balance or an unresolved state. A
  null vesting field means the replay tracked no schedule for that lot.
- Outstanding awards with their current option or RSU kind, native shares,
  vested, unvested, stopped, exercisable and releasable amounts, and expiry
  when recorded. Pending deliveries show their own quantity and settlement date.
- Outstanding warrants with exact shares and target class where known.
  Outstanding convertible positions show their own principal and currency.

The projection copies amounts as exact strings and uses null for unavailable
class or warrant amounts. Holdings carry only the applicable security and
class identities. Company totals, percentages, names, instrument terms,
source evidence, settlement result IDs and broad replay stay in the worker.
Use context-appropriate encoding for the returned OCF IDs.

A replay error, failed vesting or warrant reconciliation, cancellation or
authority failure withholds the result. After calculation, T99 verifies the
same bearer again and confirms the exact company, grant, holder binding and
ledger head with T96 before releasing the result. Apply current authorization
again for any later access.

## Documents

This projection exposes no document references. Before adding a reference,
establish an independently authorized association between the same exact
holder binding and the exact vault document version. Check current access and
privilege before returning even the reference. A later request to open it must
recheck the same company, authenticated user, grant and holder binding, and
independently authorize that exact version and record its access audit. Follow
the [T81 lock and authority contract](holder-mapping.md#t38-authorization-contract)
and [vault access contract](vault-download.md). Prior projections, links and
OCF source IDs confer no document access.

The reader uses the existing worker configuration. No transport entry point,
package export, configuration setting or dependency was added. The worker
uses Node.js 24, Zod 4.6.7 (MIT) and in-repository equity code
(AGPL-3.0-or-later). The [OCF validator](decisions/0016-ocf-validation.md) keeps
its existing Ajv 8.20.0 and pinned OCF v1.2.1 schema licence.

## My holdings

Open `/holdings` while signed in to the current company. The page shows the
verified holder's own outstanding positions and vesting as of the current UTC
date. Share and vesting amounts retain their exact strings. A position can
exist without an independently accessible instrument.

An administrator opens [Holder access](holder-access-admin.md) at
`/equity/holder-access`, finds the recipient by verified email or membership
ID, selects the posted stakeholder and reviews the exact identities and effect.
The administrator checks the approval box and selects **Assign holder access**.
To remove the assignment, look up the same recipient, review the revocation,
check the approval box and select **Revoke holder access**. These decisions
are audited. The holder path works without company-wide Equity access.
A document still requires current, independent vault access to that exact
version.

The page uses the [holder positions](holder-projection-client.md) and
[instrument](holder-instrument-client.md) clients. Document forms submit only
an opaque random choice to same-origin `POST /api/holder/instrument`. The exact
selection and references stay in the web server process. The server retains
up to eight discoveries and replaces the previous discovery for the same
verified bearer and exact grant. Each entry expires after at most five minutes,
or sooner when the bearer expires or the entry is evicted. Reload My holdings
after expiry, revocation, session renewal or service restart. Multi-process
deployments should route both requests to the same web process. A request
routed elsewhere fails closed and the holder can reload. The download uses
an uncached attachment with a fixed filename and the original bytes. An
expired choice or verified denial returns an unavailable document response
(HTTP 404), including after revocation. A failure to verify authority or
retrieve the document returns an unavailable download response (HTTP 503).
Both responses withhold the document bytes and attachment.

Follow the [projection deployment](holder-transport.md#deployment),
[instrument transport](holder-instrument-transport.md#limits-and-deployment)
and [vault download](vault-download.md) prerequisites. The web app uses its
existing `APP_URL`, runtime Supabase public configuration and private
`VAULT_WORKER_ORIGIN`. The worker keeps the service credential and vault
master key. Apply the T99 prerequisites and T108 migration and use audited
PostgREST RPCs in commit mode.

Run `pnpm test:e2e:auth holder-view.equity.spec.ts` with the
[disposable browser suite](equity-browser.md). The launcher encrypts two
synthetic originals with a disposable worker key so CI can exercise the actual
download without document conversion. The browser suite verifies independent
holders, no-scope positions, foreign and guest denials, serialized output,
the posted document version, the durable vault audit, and stale and revoked
choices. No package dependencies were added. This route uses the existing
Node.js 24, Next.js 16.4.6 (MIT), React 19.3.1 (MIT), Zod 4.6.7 (MIT),
`server-only` 0.0.1 (MIT) and Playwright 1.65.1 (Apache-2.0).
