# Leased decision continuation

The private worker uses `createWorkerDecisionContinuation` in
`apps/worker/src/agent/resume/index.ts`. Pass the exact T30 claim and a
cancellation signal. T58 and T78 verify the claim, acquire the run slot and
provide T98's encrypted checkpoint and output journals. T108 reads T101
lineage under the same owner. The continuation keeps lease information
inside the worker and can proceed after either browser session ends while
the originating and reviewing grants remain eligible.

## Verify and resume

The worker matches the authenticated interrupt and stored request against the
root action, initiating grant, run, company, request ID, original evidence,
obligation revision and proposal window from T101. It preserves microseconds
when comparing timestamps and verifies that T29 scheduled the interrupt's task
as the approval node. If the proposal exists before the interrupt
commits, the worker releases the invocation for retry. The interactive
proposal path can recover the pause.

The root decision's own job supplies the decision ID to T29 through the T66
saver. T29 verifies the saved interrupt and reloads the exact decision before
dispatch. T26 executes closures and independently confirms the committed
receipt. The worker matches that receipt to the exact action, decision,
review, approver, evidence and incremented obligation revision. An approval
that expires before execution is recorded as expired when the live decision
resolution confirms expiry. During the initial lineage read or any refresh,
T68 can see approval just before T101 sees expiry. If the status is the only
difference, the worker rereads both under the same verified owner and
requires the exact expired decision and unchanged lineage. The new read
supplies the current remaining-work flag. Other disagreements prevent
continuation. A committed execution remains recoverable after the approval
window closes.

An edit closes the original action. A replacement has its own review,
decision and job. T101 authenticates its edit chain back to the same
original pause. The replacement job verifies that anchor and records its
own result in the encrypted output journal. It can complete before or after
the root job and never delivers an answer to the root interrupt. Rejection,
editing and expiry produce terminal decision outcomes without a new effect.

## Recovery and settlement

Use a fresh verified claim to recover after cancellation, lease expiry or
ambiguous delivery. When a closure committed before the response arrived,
T26 recovers its original receipt under a current lease. When the resumed
task write already committed, T66 replays that write to advance the graph.
When the final checkpoint is present, the worker verifies that T29 has no
scheduled tasks. It checks the durable result against a fresh T108 resolution
and confirms any execution receipt through T26. The worker rereads the
replacement result after append and checks it again on restart.
Both journals share the same ordered event sequence.

A malformed or mismatched pause, unconfirmed outcome or lost authority
prevents settlement. After verifying a durable outcome, the worker returns
the latest lineage to T108. Its atomic settlement completes just this job
when related work remains or completes the run and job together when this
is the last decision. If remaining work changes or a settlement reply is
lost, check committed state before attempting recovery. A terminal run
cannot acquire a new graph owner. T68 still supports receipt recovery on a
succeeded run. An undecided replacement that expires without a job may
leave the run open for separate reconciliation.

T38 consumes the returned settlement. `released` indicates incomplete
history and retryable release. `intermediate` and `succeeded` indicate
atomic T108 completion of the current job. The poller must not complete an
already settled job. Failures surface as
`WORKER_DECISION_CONTINUATION_UNAVAILABLE` without database responses or
credential details.

## Configuration

Reuse the existing commit-only invocation gateway, worker service
credential and T98 encryption key wrapper and wrapped-key resolver. There
are no additional configuration keys or dependencies. OpenCharter uses
AGPL-3.0-or-later. The existing LangGraph and Zod dependencies use MIT.

[Leased job adapters](agent-job-adapters.md) ·
[Leased decision lineage](decision-lineage.md) ·
[Closure graph](agent-interrupt.md) ·
[Decision jobs](agent-decision-jobs.md)
