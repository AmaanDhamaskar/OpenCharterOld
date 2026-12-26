# Private sweep worker runner

The poller can construct `createWorkerSweepRunner` in
`apps/worker/src/agent/sweeps` and pass the complete queue claim and its
cancellation signal to the returned function. The runner uses the existing
T78 commit-only gateway configuration and T98 company key wrapper and
wrapped-key resolver. Supply the Compliance jurisdiction's IANA time zone,
a lead interval in days from 0 to 365, and a clock returning the current
instant. An unavailable gateway leaves the runner disabled. T38 owns
startup and polling.

T58 verifies the entire claim with T117 and independently acquires a live
invocation. The company, detector, enrolled grant and event targets come
from the fenced job and its T112 snapshot. There is no interactive session.
T113 loads complete current detector inputs before T35 plans work and
repeats the read for every preview, filing and receipt confirmation. Equity
keeps its complete ledger and applies the explicit selection. Compliance
considers eligible open manual occurrences. An empty event selection stays
empty. Protected instrument evidence cannot generate instrument findings
and can still leave a separately eligible missing consent finding.

T112 starts with 50 facts per page and retries a verified page-size error
with a smaller page. The scan fails if a single-page minimum cannot fit,
the aggregate or review bounds are exceeded, a page is missing or foreign,
or the pinned snapshot changes mid-read. No finding is derived from a
partial scan. Repeated detector reads independently confirm current
eligibility and the original enrollment. Each T32 RPC rechecks the job's
lease, enrollment and source coordinates under its database locks. The
worker verifies its T78 invocation before and after each RPC. T95 derives
the coordinates and review manifest from the fresh detector result.

Preview is advisory. Equivalent facts keep their existing disposition and
skip a new explanation. T35 uses the existing metered T58 explanation route
and deterministic fallback. Review text and private evidence do not enter
model calls, RPC coordinates or checkpoint records. The worker sends only
T32 coordinates and opaque IDs to the finding RPCs. Provider, lease and
invocation credentials stay within their private adapters.

T35 confirms the exact filing ID and receipt in a separate committed read
before T58 settles the job. Rollback indications, missing receipts, and
mismatched receipts withhold success. On an interrupted response, the
poller checks committed job state before retrying with a verified claim.
Recovery confirms committed receipts before repeating a filing under the
same attempt. A new attempt confirms its own filing IDs and T32 reconciles
the same material finding with its existing dismissal and history. If
authority changes during the run, the old owner cannot settle it.

This integration uses the existing
[T78 gateway](agent-invocation-guard.md),
[T98 journal configuration](leased-journal.md) and optional
[T99 model settings](sweep-budget.md). It adds no dependencies or environment
variables. OpenCharter uses AGPL-3.0-or-later. Existing Node.js, Zod and
LangGraph dependencies use MIT.

[Fact scan limits](sweep-reader.md) · [Detector inputs](sweep-detector-inputs.md) ·
[Finding RPCs](agent-findings.md) · [Sweep graph](sweep-graphs.md)
