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
