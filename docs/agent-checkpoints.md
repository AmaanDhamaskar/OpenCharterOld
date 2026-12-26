# Worker graph checkpoints

Create an interactive checkpoint invoker with the existing worker journal, the
trusted original run binding and the initiating user's current bearer. Give it a
trusted compiler for a root LangGraph, a strict initial input schema and the T66
channel, interrupt and decision schemas for that graph. The invoker compiles a
fresh graph and saver for each operation. The compiler receives the verified run
binding, cancellation signal and a function to verify current ownership. Load
capabilities from current authority for each invocation and check them at use. Pass no sessions, handles,
bearers or callbacks in graph state. The saver uses synchronous durability and
authenticates the full journal prefix before using its bounded plain data.

- `start(input, signal)` copies plain input and checks the input and channel
  schemas before acquiring ownership. It checks byte size, depth and node
  count with the input inside the full initial checkpoint record. Use strict,
  non-transforming schemas. Initial dispatch requires an empty checkpoint
  history.
- `recover(signal)` continues the authenticated current checkpoint with null
  input when its graph step still needs work or advancement. It requires
  exclusive ownership and current authority. An empty history, a completed
  checkpoint or a saved pause denies recovery by default. Use `resume` for a
  saved pause.
- `recover(signal, { completedStateSchema })` also accepts a completed,
  authenticated checkpoint for a still-active read or draft when the snapshot
  has no remaining tasks and its values pass the trusted schema. This branch
  returns state under the current owner without invoking the graph. The caller
  must verify the matching request, grant and result before confirming
  terminal success. Missing history, saved pauses, invalid state and
  completed compliance closures deny this recovery.
- `readPause(signal)` retrieves the sole pause's checkpoint, task and interrupt
  IDs and its validated payload from the current authenticated graph state. It is
  a snapshot. A later resume retrieves and matches the same address again.
- `resume(address, signal)` retrieves the current pause and matches all three
  IDs while it owns the invocation. Its trusted decision verifier reloads the
  committed human decision and checks the exact proposal, run, pause and live
  authority. The verifier returns the plain value allowed by the graph's decision
  schema. Verifier failure denies resume. The saver confirms the decision in the
  encrypted journal before dispatching it to the exact task.

All graph reads and dispatch use the T52 privacy guard. A graph with a model also
uses the guard for each model call, including after restart. Use the worker's
existing journal configuration and disabled tracing settings.

[Encrypted journal](agent-checkpoint-journal.md) ·
[Bounded record format](agent-checkpoint-format.md) ·
[Runtime privacy](agent-privacy.md)

## Exclusive invocation contract

Supply `ExclusiveRunInvocation` with an owner shared by all workers. Key it by
company and run across interactive calls and individual jobs. Bind acquisition
to the exact original live session and grant or the exact active job lease.
Verify the committed owner in a separate request before entering the callback.
Deny competing and ambiguous ownership. Call the callback at most once and
hold ownership until its promise settles, including on a denial or failed
append. Cleanup checks the exact owner, so a delayed release cannot affect a
replacement. Recovery after a crash follows the database expiry.

The owner supplies an abort signal for expiry and ownership loss, and a
`verify(signal)` operation that checks committed ownership and live authority.
The invoker combines caller and owner cancellation, verifies around journal
reads and appends, and verifies through decision lookup and before returning.
Use the same signal and current authority for node work. Any read, model or
effect still needs its own grant or approval check. In particular, an in-flight
operation must cooperate with cancellation and effects must use the
database-fenced execution path. The invocation owner does not grant permission
to an effect. T78 binds this contract to T77 before dispatch is enabled.

## Recovery

A restarted worker supplies current authority and the same graph schema. The
T74 journal uses the exact full revision, including interleaved audit events,
and authenticates every event before restore. A failed or ambiguous operation
requires a fresh invocation. Before the first durable pause, recovery uses the
saved checkpoint and reuses durable task writes. An exact decision can be reused
if the same pause is still current and verification still succeeds. A task whose
writes never committed can run from the beginning, so keep effects behind their
separate approval and execution fences. A stale pause, changed decision, wrong
run, revoked grant or invalid history denies dispatch.

No configuration variables or dependencies are added. The adapter is
AGPL-3.0-or-later. LangGraph 1.8.1, LangGraph Checkpoint 1.2.3, LangChain Core
1.5.5 and Zod use MIT licences.

[Runtime dependency decision](decisions/0019-agent-runtime.md)
