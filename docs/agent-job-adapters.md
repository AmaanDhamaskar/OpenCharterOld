# Fenced worker job adapters

Use `createAgentJobAdapters` from the private worker with the T78 guard and
the existing company key wrapper and wrapped-key resolver. Supply the full
T30 claim from the configured company and the worker's cancellation signal.
The adapter snapshots the claim and requires a JSON boolean `true` from
[the T117 claim check](agent-job-claims.md) before acquiring an invocation.
It passes the original lease expiration timestamp, including its offset and
fractional seconds, along with the other claim fields. T78 independently
verifies committed ownership before either callback runs, bounds requests by
its monotonic deadline and rechecks ownership before settlement.

If the owner signal aborts while either callback is pending, the adapter
rejects the caller with `AGENT_INVOCATION_UNAVAILABLE`. T78 still observes the
callback through completion and checks the fence before cleanup. Cancellation
or expiry bars further protected work and settlement under that owner. The
database slot remains fenced until its expiry.

## Sweeps

Use `runSweep(claim, signal, bindOperations)` for an Equity Record Integrity
or Compliance job. The private worker binds detector input, preview, filing
and receipt reads inside the provided callback. It receives the exact owner
and a completed T112 fact snapshot with pinned recheck and review functions.
Recheck the facts after processing them and before using the result. The
callback also receives the bounded audit history interface. Audit producers
clear plaintext buffers they own.

The adapter derives graph identity from the verified T57 snapshot. It gives
T99 only the T112 budget binding from that owner. The graph receives the
metered wording function and the bounded checkpoint and output journals.
The optional explanation uses the configured drafting route. T56 requires a
new reservation and separate confirmation before provider I/O. A recovered
reservation with the same operation ID uses deterministic wording without
another provider attempt.

The checkpoint and output views share the full T55 sequence, including audit
events. T98 authenticates the complete encrypted prefix for each read. T35
validates the ordered recovery outputs and rechecks committed filing
receipts under the current attempt before confirming an output. The sweep
result is returned after T78 atomically succeeds the run and job. The poller
can retry an unconfirmed result only after checking committed state and
acquiring current ownership.

## Decision jobs

Use `runDecision(claim, signal, run)` for a recorded `action_resume` job. The
private continuation receives the T108-verified lineage, a fresh read of that
lineage under the same owner, the T66 saver factory and the T98 output
journal. The continuation verifies the authenticated pause and durable
decision result before returning the latest exact lineage as
`durableLineage`. An approval requires a confirmed execution receipt. The
decision path exposes no sweep facts, explanation callback or general read
capability. Interactive invocations retain their own session verification.

The return value includes the T108 settlement outcome. `released` leaves
the job available for retry. `intermediate` completes the current job while
related work still needs the run. `succeeded` completes the last job and run.
If settlement loses its reply, check committed state before another
attempt. The poller must not settle a completed job again.

## Configuration

Reuse the [T78 verified gateway](agent-invocation-guard.md), the
[T98 journal and encryption configuration](leased-journal.md) and the
[T99 model settings](sweep-budget.md). Lease credentials, invocation fences
and provider configuration stay in the private worker. Observe the owner
signal and await protected operations so guards can verify both release and
settlement. The integration adds no dependencies or settings. OpenCharter
uses AGPL-3.0-or-later. The existing LangGraph, LangChain Core and Zod
dependencies use MIT.
