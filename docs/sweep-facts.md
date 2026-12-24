# Authorized sweep facts

Migration 05100 gives the worker two read operations for an active Equity or
Compliance sweep. The job claim and independently verified T78 invocation
provide `p_company_id`, `p_run_id`, `p_job_id`, `p_lease_token`,
`p_invocation_id` and `p_fence`. Use the worker service role in a read
committed transaction. The database checks the exact job, attempt, lease,
owner, enrolling admin, grant, account and active schedule version. The
worker keeps its lease and fence private and uses the T78 cancellation deadline.

## Read the scope and facts

Call `read_sweep_facts` with `p_offset=0` and `p_limit` from 1 to 250
(default 50). The page binds the company, run, job, attempt, invocation, actor,
exact membership timestamp, role, workspace scopes, workspace, task, job kind,
schedule and schedule version. Preserve the membership timestamp's microseconds
and the schedule and ledger revisions as decimal strings. The job's effective
T72 targets appear as ordered `{kind, id}` references. A null target list
denotes a full scan. An empty list denotes targeted work with no remaining
eligible references. A Compliance document target selects no deadline because
an open manual obligation has no completion evidence.

Each page returns `offset`, `items`, `next_offset`, `complete` and an opaque
`revision` identifying its eligible snapshot. Page in order using exactly the
returned `next_offset` and pass the same revision as `p_expected_revision`.
Require matching identity and revision, advancing offsets and a terminal
`complete=true` with a null next offset. The worker should pin the first
revision again after gathering review inputs and before accepting a snapshot.
Use a fresh snapshot for T95 before every finding operation. The revision
binds eligible targets, the ledger revision or exact open occurrence
revisions, eligible evidence and ordered review decisions. Fact selection and
revision capture use the same database snapshot. Expiry and authority are
rechecked before the RPC returns.

The operation caps a scope at 5,000 rows and a page's item JSON at 12 MiB.
It returns no aggregate count. SQLSTATE `54000` indicates that a supported
bound was exceeded. A worker can reduce the page size for a byte limit while
keeping the same snapshot requirement. Keep the Equity reader's 16 MiB
aggregate bound and T33/T35 review and finding limits. SQLSTATE `22023`
indicates malformed arguments. `P0002` indicates unavailable authority,
facts, coordinates or a changed revision. On a partial or stale scan,
discard all accumulated inputs and retry under a qualifying live owner.
Never pass a partial projection to a detector.

### Compliance

The items have the T34 open manual occurrence shape. They carry the exact
occurrence ID, stored civil deadline, revision, rule reference, source
citation, last review date and current eligible owner's role. The enrollment's
admin role is the routing fallback if the recorded owner lacks a current
eligible Compliance grant. The role carries no permission to act. Treat source
text as untrusted. T37 supplies the explicit current instant, configured
jurisdiction time zone and lead interval. Each recurring occurrence retains
its independent ID. Completed, foreign and out-of-target occurrences
contribute neither items nor revision inputs.

### Equity

`ledger_revision` is the complete current posted revision. Keep the complete
ordered `row` projections for the T33 ledger, including nontransaction OCF
objects and both stakeholder change event types. T33 needs the full ledger
for its OCF index and to detect shared instruments even when it examines one
targeted row. Each transaction has an associated `transaction` object with
`selected`, `consent_linked`, `instrument_status`, `suppress_instrument_finding`,
`instrument` and `review_available`. The `selected` flag intersects the approved posting and
document links with the live target batch. Only selected transactions may
produce findings for that job.

The consent flag describes the original approved manifest. Its locator is
unnecessary for detection and is omitted. An instrument can be `missing`,
`unavailable` or `current`. Missing means the approved manifest has no
instrument link. Unavailable means the manifest link has no eligible current
projection. It reveals no document ID, version ID, title, format, reason or
review metadata. For current instruments the reader returns the exact
nonprivileged Equity document and head version under the T72 media allowlist,
as required by T89. M3 Vault has no separate seal flag. When one exists,
add the authoritative seal predicate here and to T72/T89 eligibility.

The revision pins `suppress_instrument_finding`. This Boolean is true when
the approved manifest has an instrument link and the exact linked version
fails T32's source check. It supplies no locator or denial reason. T111 and
T113 use it to suppress `instrument_evidence_unavailable` before preview
while retaining the selected transaction, its ledger row and its other
eligible findings. When the flag is false and the status is `unavailable`,
T32 can preview an unavailable finding for a stale head or unsupported
head media.

For a recorded link without a live locator, use a local non-resolving
stand-in pair in the detector input so T33 distinguishes unavailable evidence
from a missing link. Keep stand-ins collision-free within the ledger and
out of audit records, findings and lookups. T33 neither opens nor cites an
unavailable instrument. Use `signature: null` for eligible sources in M3.
The database marks `review_available` only for selected convertible
transactions with a unique eligible instrument link and at least one
affirmative review.

## Read exact reviewed evidence

Call `read_sweep_instrument_review` with the same owner, the zero-based
absolute row offset, the page revision as `p_expected_revision`, and
`p_material` set to `status`, `text`, `suggestions` or `decisions`. The
database resolves the only eligible version from the pinned row. It checks
the existing Vault scope and repeats the snapshot check under the document
lock that fences head and review changes. The three material reads reuse the
existing audited Vault extraction RPCs. They return the existing encrypted
receipts and full ordered decision manifest, including dismissals. Original
documents and PDF derivatives are outside this interface.

Use a verified commit-only gateway for every review read. Configure every
PostgREST instance on the serving
path with `PGRST_DB_TX_END=commit` and forward RPC POSTs without caching
or replay. Keep `AGENT_INVOCATION_COMMIT_ONLY_GATEWAY` unset until the
serving path passes verification. For each of `text`, `suggestions` and
`decisions`, verify that a synthetic request with `Prefer: tx=rollback`
still commits its exact Vault audit row using an independent database
connection. Verify that `status` returns metadata without a content audit.
Accept responses only through the verified gateway with an absent
`Preference-Applied` header or a single `tx=commit` value. Treat rollback
or an ambiguous header as a failed read.
[Gateway verification](agent-invocation-guard.md#verify-the-deployment-gateway)

Use the existing signing helpers to authenticate and open those specific
receipts. Assemble the audited page projections expected by T33 and T95
from the exact review receipts. Keep ciphertext, wrapped keys, plaintext
and metadata in the existing worker trust boundary. Validate the returned
identifiers, maintain the existing review limits, and recheck the pinned
snapshot before using the gathered evidence. A missing or invalid receipt
cannot substantiate a term mismatch. [Vault receipts](extraction-reads.md) ·
[Detector coordinates](finding-coordinates.md)

There is no new storage, dependency, environment variable or licence change.
The migration and [synthetic rollback tests](../supabase/tests/sweep_facts.sql)
use AGPL-3.0-or-later. [T78 ownership](agent-invocation-guard.md) ·
[T72 targets](sweep-events.md) · [T89 eligibility](finding-access.md)
