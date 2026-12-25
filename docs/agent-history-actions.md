# Closure receipts for interactive history

Migration 05220 gives the private history worker a read of the action lineage for one
registered Compliance closure. The initiating actor can return in a new live session
with the exact original grant, including its microsecond-level version. The original
session remains part of T105 registration provenance. A review or decision stays
attributable to its own actor after their session ends or grant changes.

## Verify a receipt

First verify the current viewer's bearer and recover the T104/T124 projection under
the T105 binding. Call `read_agent_history_action_receipts` in a separate PostgREST
request with the worker service role. Supply the verified viewer claims, registered
company, run, request, actor and grant, and the root proposal's action, obligation,
revision and exact evidence version from the authenticated projection. Keep UUIDs
and precise timestamp strings intact.

The result has `company_id`, `run_id`, `request_id` and the ordered `actions` array.
The first action matches the registered request. Each edit points to its immediate
replacement. All steps keep the same originating run, grant, effect and obligation
revision. The worker gets at most 32 actions, with an exact eligible nonprivileged
Compliance document and version for each. A missing or ineligible step, mismatched
review, missing continuation job, incorrect execution binding or longer chain
withholds the full result with SQLSTATE `42501`.

Each action includes its proposed obligation and evidence, proposal window and
current receipt status. Where present, it includes its decision's review, decision
ID, deciding actor and timestamps, the replacement action ID, and the continuation's
job ID and stored status. Unused fields are null. The job state is separate from
the action outcome. A rejected or edited decision remains attributable while its
job is queued, leased or settled. A live undecided proposal is pending. An expired
proposal or unexecuted approval is expired unless the run or job was cancelled.
An unresolved action whose run failed or whose obligation is no longer open at its
proposed revision is unavailable. The historical proposal revision remains in the
receipt to check against the journal.

Report execution only when an exact T26 execution row matches the approval and the
completed obligation at the incremented revision, with the same evidence, approver
and completion time. `execution_id`, `executed_at` and
`executed_obligation_revision` identify this effect. The execution is recoverable
after the approval expires or the run settles. The worker checks the exact T92
decision/job identity and T26 result from the root journal or the independently
authenticated replacement result against the matching row. A T124 projection and
these receipts stay private until T106 completes its current resource, journal-head,
authority and confirmed audit checks.

## Match recovered closure history to current receipts

T106 calls `verifyClosureHistoryReceipts` with the independently verified T105
registration, verified claims from the current viewer, and T124's authenticated
recovery. The original session stays with recovery. The validator derives the
exact RPC arguments from the registered actor and grant and the recovered root.
An empty or interrupted graph with no recovered proposal yields no action
projection and needs no receipt call.

Provide a commit-only service RPC for `read_agent_history_action_receipts` that
honors the supplied abort signal and enforces the supplied 64 KiB limit while
reading the successful UTF-8 response. The validator parses the JSON object
with duplicate-key rejection and allows at most 32 linked actions. It checks
proposal windows, edit times, evidence versions, decision and review identities,
and job and execution fields. T123 supplies the current status from its database
snapshot. The worker compares timestamps at microsecond precision.

The private result retains that snapshot's action receipts and job status
alongside graph progress and authenticated outcome status. An edit's receipt can
exist while the original graph is paused. Replacement results are matched to
the corresponding action independently of journal order. If the current receipt
shows execution, the validator also requires the corresponding authenticated
T26 result with the exact decision, approver, evidence, execution time and next
obligation revision. A saved expiry can coexist with a later cancellation of
the same unexecuted approval. A cancelled action receipt requires a cancelled
run in recovery or a cancelled job in the receipt. Every succeeded job requires
a matching authenticated outcome, and a succeeded root job also requires a
complete graph. If recovery lacks the evidence for a later settlement, withhold
the projection and recover the journal again. Missing execution evidence,
substituted evidence and inconsistent replies also withhold the projection.

Before any release, repeat the receipt verification with fresh T123 data and
compare the private result. Also recheck T105 authority, current resource
eligibility and the authenticated journal head, and confirm the committed audit
in a separate request. A changed result requires fresh verification before
release. Keep the private receipts and graph progress inside the worker and
filter unavailable evidence and its references. History remains read-only.

## Deployment and verification

Apply migration 05220 after 05210. Use the existing commit-only PostgREST gateway and
worker service credential. The receipt call makes no writes and acquires no
invocation or job lease. It returns no session or lease identifiers, document
contents, or unrelated reviews. T100 and T114 retain their own authorization.
Database tests run on isolated Supabase and roll back their fixtures.
The validator adds no configuration or dependencies. OpenCharter uses
AGPL-3.0-or-later and the existing Zod dependency uses MIT.

[T105 history access](agent-history-access.md) ·
[T104 history projection](agent-history-projection.md) ·
[T92 decision continuation](decision-continuation.md) ·
[Rollback tests](../supabase/tests/agent_history_action_receipts.sql)
