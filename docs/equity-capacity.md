# Equity posting capacity

T69 can use the internal Node.js helper
`packages/equity/src/ocf/posting-capacity.ts` for both preview and execution.
Pass the complete [authorized T66 ledger snapshot](equity-reading.md) and
the exact ordered objects from the prepared or verified proposal. Pass the
proposal's bound `companyId`, `expectedRevision`, `intent`, `source`, and
`importContext`. Native postings have source `native` and a null import
context. An import has source `external`, the decoded T12 import context,
and prior revision `"0"`. The initial revision must contain the ledger's
one issuer. A native posting can extend revision one of either source.

Pass explicit `as_of` and `generated_at` strings for native postings.
For native additions to an imported ledger, supply `generated_at` in
whole-second UTC form, such as `2026-01-01T14:30:00Z`. An initial import
uses its own exact manifest dates and comments, including an absent or
empty comment list. All dates come from the inputs.

Success gives T69 the resulting revision, ordered original payloads and
the byte budget used by T23. The helper applies the T15 JSON guard to the
entire array. It reruns the real [T13 OCF encoder](ocf-packages.md#encoding),
including revalidation of the emitted package against the pinned schemas.
Order is preserved within each emitted collection. Failures carry only a
fixed code and message. T69 still checks references, transaction replay,
and evidence. Keep the T27 authority, approval and atomic commit checks on
their existing paths.

## Reader budget

The capacity calculation models the T23 `row_to_json` projection with
the complete payload and repeated OCF ID and object type. It uses the
original company and row UUIDs and each stored revision, position and
source. New rows use the next revision, one-based batch positions, and a
fixed-width placeholder for the database-generated UUID. Outer fields use
compact JSON. The payload uses T59's PostgreSQL JSONB text encoding,
including spaces, escapes and UTF-8 lengths. The computation assumes the
canonical safe-integer JSONB emitted by the verified posting path. The
atomic SQL check uses the actual stored JSONB for its final decision.

T23 budgets two additional bytes for each row and two for each 250-row
page. Limits are inclusive at 5,000 rows and 16 MiB, with independent T15
and T13 limits. The [synthetic verification query](../packages/equity/src/ocf/posting-capacity.vectors.sql)
uses PostgreSQL 17's `row_to_json` in a read-only transaction and checks
single-row counts and the totals across the page boundary.

## Retained import comments

T53 supplies the original comments to the authorized exporter. The T66
snapshot exposes the first revision's source, so the capacity check can
reserve space for hidden comments after an import. T47 and T12 cap the
complete import context at 64 KiB of UTF-8 JSONB. The helper subtracts the
known context framing for empty comments, the exact issuer ID, the fixed
digest width and the shortest valid date lengths. The remaining allowance
bounds the additional compact JSON bytes and UTF-16 text. The node reserve
uses the maximum possible number of strings at that allowance, capped by
the OCF array limit. Comments have one array level and string entries.

The check reserves that space in the actual T13 manifest and package. It
can decline a near-limit posting whose real comments would fit, including
where compact filenames would make room. When exporting a ledger with
later native additions, T31 should use the same whole-second UTC form and
preserve the actual comments returned by T53. The new date strings then
use no more context bytes than the original import dates.

The helper uses Node.js 24, Zod 4.6.7 (MIT), and the existing T13 Ajv
8.20.0 (MIT) validator. Application code is AGPL-3.0-or-later.
The official OCF v1.2.1 schemas retain their
[separate licence and provenance](decisions/0014-ocf-reference.md).
The helper is internal and uses the existing dependencies and configuration.
