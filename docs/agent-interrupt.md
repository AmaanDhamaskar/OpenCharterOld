# Obligation closure approval graph

The closure graph uses the pinned LangGraph interrupt and the T66 journal
saver. Its first node submits the exact T80 prepared request. Its second node
pauses with the verified T80 receipt. Submission confirms that the proposal
exists. Resolve the latest action status through the authorized intake or
decision path. The private worker owns both graph entry points.

## Interactive invocation

T91 uses the T27 invoker and T78 ownership for the original live session and
grant. Give the invoker `closureApprovalGraphData`, `closureApprovalInputSchema`
and a compiler that calls `compileClosureApprovalGraph` with a proposal context.
Project the T80 prepared binding into `{ request }` by omitting the session ID.
Supply that independently verified projection as the context's expected input.
Bind `propose` to T80 with the original complete preparation and current
same-session bearer held outside graph state. On restart, reload the same
registered command and preparation under live authority. A retry reuses its
request ID. A newly selected obligation or evidence version requires a
separate deliberate request.

Use `start` for empty history and `recover` for unfinished pre-pause state.
For a paused run, read the authenticated current pause and verify release under
T78 before returning the permitted summary. The graph checks the exact run,
initiator, grant, request, displayed revision and evidence when it accepts
the independently confirmed T80 receipt. The saver commits the proposal and
interrupt as separate durable steps.

## Decision continuation

T92 holds T78 ownership for the exact T68 decision job. Its compiler uses a
decision context with the tenant, run, job and decision IDs. Keep the lease
token in the injected adapters. Bind `resolve` to the T68 resolver and
`execute` to the T26 executor for that same exact claimed job.

1. Under ownership, reload the authenticated current pause. Verify its exact
   checkpoint, task and interrupt IDs. Independently reload the stored T68
   resolution. Pass the pause payload, job identity and resolution to
   `verifyClosureApprovalDecision` before calling the saver. This preflight
   prevents a wrong job from appending a decision to the pause.
2. Give `saver.resume` the same address and the returned decision ID. T66
   confirms its durable binding before delivery to the interrupted task. The
   graph compares the stored interrupt with the immutable proposal and
   reloads the decision under current ownership before taking any action.
   The scalar is a journal reference. The active lease and verified decision
   control execution.
3. Rejection, edit and approval expiry produce terminal outcomes with no
   execution dispatch. An edit terminates the original action and records
   the replacement ID. The replacement has its own review, decision and job.
   T92 handles that job separately even if it arrives first. A replacement's
   independent approval never answers the original pause.
4. For approval or an already executed decision, use T26. T26 fences the
   effect with the current lease and independently confirms its committed
   receipt. The graph requires the matching execution ID, action, decision,
   review, approver, obligation revision and evidence. The committed receipt is
   recoverable under a new lease for the same job after a lost response.

An ambiguous or unavailable proposal or execution leaves recovery to a fresh
invocation. T26 reports stale targets and other unconfirmed effects as
unavailable. The graph preserves the distinction between this retryable
state and a verified terminal outcome. If the task write is durable, T66
reapplies it without redispatch. If the graph has already completed, T92
verifies the authenticated final state, live decision authority and result
before job settlement. Keep paused or incomplete history out of the terminal
settlement path.

The private history records the initiating selection, the proposal, the
decision ID referencing the immutable human decision, and the terminal result
with its approver and review IDs. Sessions, leases, credentials and adapter
errors stay outside graph state. Use the T94 runtime privacy guard for each
invocation and state read. Each injected graph operation checks privacy after
awaiting live authority.

Use the existing T27, T78, T80 and T26 configuration. No new variables or
dependencies are required. The graph is AGPL-3.0-or-later. The pinned LangGraph
1.8.1, LangGraph Checkpoint 1.2.3 and Zod dependencies use MIT licences.

[Checkpoint format](agent-checkpoint-format.md) ·
[Invocation ownership](agent-invocation-guard.md) ·
[Proposal contract](agent-proposer.md) ·
[Decision jobs](agent-decision-jobs.md) ·
[Executor](agent-executor.md) ·
[Runtime privacy](agent-privacy.md)
