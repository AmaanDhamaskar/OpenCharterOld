# Private sweep fact reader

Use `guard.sweepFacts(ownership, signal)` inside an active T78 leased Equity
or Compliance sweep callback. Pass the callback's original ownership object.
The guard verifies the exact job, run, attempt and invocation before and
after every T57 request. It supplies the lease and fence inside the private
transport. Interactive owners, decision jobs, other guard instances and
settled callbacks have no reader.

The reader matches every page to the same enrollment, microsecond membership
version, workspace, task, targets and revision. It derives the scheduled
T02 grant and does a final one-row check at the end of the scan to confirm
the terminal coordinate and pinned revision. An empty scan is confirmed at
offset zero. A failed check withholds the whole scan.

The worker receives a complete `snapshot`, a private `budgetBinding` for
the T99 explainer, a `recheck(signal)` function and a pinned
`readReview(offset, material, signal)` function. T99 uses the enrollment
confirmed by this scan, or independently reads T57 at offset zero when the
budget binds first. Both paths share the enrollment pin for that invocation.
The snapshot carries the T02 grant and bounded facts. Keep the private
binding and all reader functions in the worker adapter.

Equity returns the ordered ledger, including nontransaction objects,
transaction selection and redacted instrument eligibility. The reader
rejects a selection when the visible targets and link state rule it out.
Decimal amounts and revisions remain strings. OCF integer values may have a
zero-only fractional part in the database response. A targeted Equity sweep
keeps the full ledger, even when its target set is empty. Compliance returns
only open manual occurrences in scope. A null target set represents a full scan.
An empty target set stays empty. A Compliance evidence-document target
does not select an open manual occurrence.

## Reviewed instruments

Only a selected, current, uniquely linked instrument marked reviewable by
T57 can be read. Use its absolute zero-based snapshot offset. The reader
rechecks the coordinate before requesting status, text, suggestions or
decisions. It validates the exact company, document, version and receipt
shape, including dismissed decisions, then rechecks the pinned revision.
These receipts stay encrypted and private to the worker. The two wrapped key
versions accept exact JSONB integers such as `1.0` with up to 16,383
fractional zeros. Other review numbers, including proposal and page counts,
decision indexes and encrypted payload versions, use canonical integer
spelling. Recheck again after subsequent evidence processing and before
using the snapshot.

The reader starts with 50 facts per page. On a verified T57 limit error
it halves the page size, retaining the offset and any pinned revision.
It carries that smaller size forward and fails if a one-row request still
exceeds the limit. It permits at most 5,000 facts, 12 MiB of item JSON
per page, and 16 MiB for the serialized ledger rows or Compliance
occurrences. Review derivatives can contain at most 8 MiB of
ciphertext before encoding. The decision manifest permits up to 128
decisions and 16 KiB of ciphertext per decision. T78 supplies the
ten-second request timeout, invocation deadline and cancellation.
Malformed, oversized, stale and incomplete replies fail with
`AGENT_INVOCATION_UNAVAILABLE`. Retry from a complete scan under
current ownership.

## Configuration

Reuse the T78 Supabase URL and credentials. Enable
`AGENT_INVOCATION_COMMIT_ONLY_GATEWAY` only after verifying the exact
serving path. Configure every serving PostgREST instance with
`PGRST_DB_TX_END=commit` and forward RPC POSTs without caching or replay.
Check that synthetic requests with `Prefer: tx=rollback` still commit the
exact audit row for text, suggestions and decisions, using an independent
database connection. Confirm status creates no content audit. The worker
accepts an absent `Preference-Applied` header or one `tx=commit` value.
Clear the opt-in before changing transaction settings or routing.

Disposable CI exercises both production reader scopes through T84. The
Equity probe checks the committed audit count independently for each
material under the worker's normal preference and under a raw rollback
preference. It checks the original Vault key at full PostgreSQL scale
before the leased decision worker retrieves that same key.

There are no new settings or dependencies. OpenCharter worker code uses
AGPL-3.0-or-later. Node.js and the existing Zod dependency use MIT.

[T57 fact and audit contract](sweep-facts.md) ·
[T78 gateway verification](agent-invocation-guard.md#verify-the-deployment-gateway) ·
[T99 budget binding](sweep-budget.md)
