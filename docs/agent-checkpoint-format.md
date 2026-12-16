# Interactive graph checkpoint format

The internal `JournalCheckpointSaver` binds a compiled, root `StateGraph`
to one trusted interactive run UUID. The graph's thread is that UUID and its
namespace is the empty string. Use `invocationConfig()` with
`runWithAgentPrivacy` for initial input and current-state reads.
The saver uses synchronous durability.

The graph producer supplies trusted node names, channel validators, the
interrupt payload validator and the scalar resume validator at construction.
Use strict, non-transforming Zod schemas for data the graph needs after
restart. Put only that data on persisted channels. Supply authority, sessions
and capabilities separately through the worker. The saver retains no runnable
options, caller metadata, callbacks, session, bearer or executable objects.
Version 1 supports plain state, start and named branch channels, an interrupt
without an embedded response schema, and one interrupted task per
checkpoint that can resume. A task can interrupt only once and must emit at
least one state or branch write when it consumes the decision. The task can
run again from its beginning after an interrupt. Keep effects behind live
approval and authority checks.

## Encrypted journal binding for T27 and T74

Supply a private `CheckpointJournal` bound to the same exact company, run
and grant as the saver. The two methods have the following contract.

- `read(): Promise<{ revision: number; records: readonly string[] }>`
  returns the complete checkpoint protocol prefix in authenticated commit
  order. Recover the T60 verified journal snapshot, use its committed sequence
  as the revision and read every protocol payload under its checkpoint
  purpose. Unrelated authenticated journal events may advance the revision
  without appearing in the returned array. Decode protocol bytes as strict
  UTF-8, recheck live authority before returning, and reject incomplete,
  changed or excessive snapshots. Enforce the limits while collecting data.
- `append(expectedRevision: number, payload: string): Promise<void>` checks
  the exact live run grant and commits one checkpoint-purpose event at the
  next journal sequence only if the full journal head still equals
  `expectedRevision`. Resolve only after confirming the durable append.
  Propagate conflicts and ambiguous outcomes as failures. Follow T17's
  sealed-record retry procedure. A fresh saver replays the confirmed prefix
  and skips exact duplicate entries without an additional append.

The worker owns the session, encryption, plaintext buffer cleanup and
authorization. The saver orders its own appends and stops appending after a
failure. The journal revision guards storage against concurrent writers.

## Resume path for T27 and T29

1. Serialize the whole invocation across workers for the run, including pause
   lookup, approval verification, decision append and graph dispatch.
2. Use `runWithAgentPrivacy` and `getState` to read the current checkpoint ID
   and the interrupted task's interrupt ID. Reload the stored human decision
   and verify its exact proposal, run, pause and current authority.
3. Await `saver.resume(graph, checkpointId, interruptId, decision)` on the
   same saver used to compile the graph. This is the only supported resume
   path. It checks the current checkpoint and exact interrupt, then appends
   a decision record bound to that checkpoint, task and interrupt, or
   confirms the exact decision is already durable. After confirmation it
   invokes the graph through the privacy guard with null input and the exact
   checkpoint ID. During this invocation the saver supplies the scalar in
   the selected task's pending `__resume__` array, which the pinned runtime
   reads into that task's scratchpad.

Use a fresh saver and graph after an append failure. Retry with the exact
checkpoint, interrupt and decision if the pause is still current. If task
output is already durable, LangGraph reapplies it without rerunning the
task. A conflicting decision or stale checkpoint fails before node
dispatch. If an unfinished sibling interrupts during recovery, it can
save its own pause. The checkpoint then has multiple interrupted tasks and
fails the v1 single-task resume check. The worker owns authority checks and
effect execution.

## Version 1 records

Each append is compact ordinary JSON with `version: 1`, the zero-based
protocol `position`, `thread` and `namespace`. Checkpoint records contain the
pinned version 4 state, the previous checkpoint ID or null, and metadata
limited to source, step and empty parent namespace mapping. Checkpoint
lineage is linear and the appended head is current regardless of clock
skew. The saver reads only the current checkpoint by ID and lists history
newest first with parent pointers.

A write record contains the checkpoint and task IDs, the pinned serialized
task path and the ordered channel/value pairs from one `putWrites` call.
Each checkpoint and task can have one interrupt record followed by one
completion batch, or a completion batch without an interrupt. A completion
includes the entire ordered array of ordinary and control writes and is
immutable. An exact append retry matches the path and every ordered pair,
including the position of `__resume__`. It returns without adding a record
or output. Changed values, a moved resume, reordered, missing or extra
pairs, and new writes to an earlier checkpoint fail. Replay applies the same
validation and requires a prefix with one stored record for each accepted
append.

A decision record contains the current checkpoint ID, the sole paused task's
ID and path, the interrupt ID and the scalar answer. Only the private resume
path appends it. An interrupted task completes only with a matching
task-level resume and a state or branch write in the same batch. An
uninterrupted task with no output can save the single `__no_writes__` marker.
A checkpoint with an unresolved interrupt cannot advance to a child.
When building tuples, the saver orders tasks by path and task ID and places
resume and interrupt controls before each task's ordinary outputs, which
retain their recorded order.
Unknown fields, malformed values, checkpoint-wide resume writes and
legacy or constructor formats fail. The inherited serializer
and delta history operation fail closed. This format has no graph forks,
deletion, filtered history,
subgraphs, dynamic sends, error payloads or delta channels.

A record has at most 64 KiB of UTF-8, 4,096 visited values, depth 16, 128
members per collection, 8,192 UTF-16 code units per string value and 32
writes per batch. The prefix is limited to 128 records and 2 MiB of UTF-8.
Excess history fails recovery, including when the current checkpoint alone
would fit. No environment variables or dependencies were added.
The pinned LangGraph 1.8.1, LangGraph Checkpoint 1.2.3 and Zod packages
use MIT licences.

[Pinned runtime loop](https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/loop.ts) ·
[Pinned task scratchpad](https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/algo.ts#L1512) ·
[Pinned saver interface](https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph-checkpoint%401.2.3/libs/checkpoint/src/base.ts) ·
[Worker journal](agent-journal.md) · [Runtime privacy](agent-privacy.md)
