# Bounded sweep graphs

The private worker can use `createRecordIntegritySweepGraph` or
`createComplianceSweepGraph` from `@opencharter/agent`. Each compiles a
LangGraph workflow for the detector named by the job. Run the workflow under
the exclusive owner for the exact leased company, run and job attempt.

1. **Detect** from current audited projections. The Integrity graph verifies
   the tenant, actor, membership, membership version and complete ledger
   revision. Both graphs verify the bound workspace. Compliance checks the tenant
   and uses the time and time zone from the current reader. The detectors exclude unavailable source text
   and privileged records. The Integrity graph skips unsigned findings pending
   authoritative filing support.
2. **Deduplicate** through the T32 preview. A duplicate or dismissed finding
   skips explanation generation. T32 decides whether a change is material.
3. **Explain** with the optional metered adapter. Before considering an
   explanation for a saved `new` disposition, the graph derives current
   coordinates through T95 and asks T32 for the live disposition. A duplicate
   or dismissal since dedupe suppresses the model call, including after a
   restart. The adapter receives fixed wording choices and a proposed review
   step. The graph validates the reply with Zod and accepts only one offered
   summary with the original step. It uses the first summary and the same
   review step when the adapter is disabled, declines the call or returns an
   invalid response. If a deadline passes during the workflow, the graph
   refreshes its summary without another model call. The encrypted history
   records the wording choice. T32 supplies the inbox review step.
4. **File** even for duplicate and dismissed facts. T95 reconstructs the exact
   request from freshly read projections before every preview, write and
   receipt lookup. This refreshes eligible versions, full review manifests,
   obligation revisions and severity. A material change during a workflow
   requires a fresh detection run. T32 keeps existing dismissals on equivalent
   filings and clears them on supported material changes.

For targeted Equity jobs, the trusted T57 adapter supplies
`targetTransactionRowIds` from the returned transaction rows whose `selected`
flag is true. Posting and document targets can both contribute row IDs.
Preserve the full ledger snapshot and its posted evidence for the OCF index
and shared-instrument checks. Omit both target fields for a full sweep, or use
the existing `targetTransactionRowId` for a single transaction. An explicit
empty array yields an empty plan. Each list accepts up to 5,000 distinct
transaction row IDs from the pinned ledger. Supplying both target fields
or an unknown, malformed or repeated row ID rejects the input.

Pass `suppressInstrumentFindingRowIds` with the row IDs for which T57 returns
`suppress_instrument_finding`. Each ID must identify a transaction with a
recorded instrument link. A suppressed row contributes no instrument findings
or review-source lookups. It can still produce a missing consent finding.
An eligible link with an unavailable current source can still produce
`instrument_evidence_unavailable`. The detector applies selection and
suppression before counting findings. The adapter reads review material
only for selected rows marked `review_available`.

T95 verifies each planned finding against the live selection and source
eligibility. If recovery reaches a previously planned finding whose row is no
longer selected, the graph rejects that finding as stale before its next
preview, explanation, receipt lookup or filing. These inputs use the
existing configuration and licences.

Each sweep accepts at most 128 planned findings. Compliance accepts at most
5,000 projected occurrences. An excess or truncated result fails closed
before preview. The T66 saver writes a bounded plan, dispositions, explanation
choices and filing IDs to the T58 encrypted journal. Each operation checks
ownership and cancellation before dispatch and after the reply. T94 checks
the live privacy environment after authorization waits. Review quotes, legal
source text, provider requests, credentials and lease tokens stay out of the
checkpoint. Its filing capability is limited to T32 inbox findings.

Use a fresh graph instance with a live owner to recover after an interruption.
An exact filing has a stable UUID for the job attempt and current verified
coordinates. The graph checks for an independently committed T32 receipt before
filing and reads it again after a write. It verifies the company, run, job,
attempt, filing, workspace, fact version and severity. Recovery repeats this
confirmation even when the encrypted checkpoint already recorded completion.
A new attempt files current eligible facts under its own lease and checks its
own receipts. Unavailable or changed evidence fails closed.

Before returning verified recovery results, the graph commits a version 1
`sweep_recovery` record under the encrypted journal's `output` purpose. The
record binds the exact company, run, job, workspace and attempt to the ordered
fact keys, verified filing IDs and bounded explanation notes. If time advances
and wording changes, the record includes the new fallback. Recovery always
rechecks current evidence and receipts. When the latest recovered record
matches the verified result, the graph reuses that record. If the filing
commits before the output append, the next invocation recovers the receipt
and retries the output. If the output commits before its reply is lost, the
next invocation confirms the same record in the authenticated journal.

T37 supplies narrowly scoped source and finding operations, including live
eligibility for event targets and complete projections. T58 supplies the
owner-bound checkpoint and output journals, cancellation deadline, guarded
model usage and settlement. The output adapter uses T55 and T98 for the same
leased run as the checkpoint adapter. Its `read` returns the complete ordered
sweep recovery output prefix and the authenticated head sequence of the full
journal. Its `append` takes that sequence and returns after confirming a durable
append in a separate request. Both operations enforce the live invocation and
shared history limits. The graph bounds the recovery output prefix to 128
records, 64 KiB per record and 2 MiB total. These output events stay outside
the T66 checkpoint record array. They advance the shared journal revision
and count toward the full encrypted history limits.

Model reservations use the stable call ID across retries of the same material
fact. Keep that ID inside the metering adapter and enforce the shared
reservation before sending the fixed instruction and wording choices to a
provider. The graph accepts no provider credentials or configuration. Use
existing worker model settings and disabled tracing configuration.

Tests run compiled graphs with synthetic inputs, mocked providers and an
in-memory journal exercising the real T66 format. The change adds no
dependencies or environment variables. LangGraph, LangChain Core, LangGraph
Checkpoint, LangSmith and Zod use MIT. OpenCharter uses AGPL-3.0-or-later.

[Finding storage](agent-findings.md) · [Verified coordinates](finding-coordinates.md) ·
[Checkpoint format](agent-checkpoint-format.md) · [Runtime privacy](agent-privacy.md)
