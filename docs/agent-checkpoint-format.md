# Interactive graph checkpoint format

The internal `JournalCheckpointSaver` binds a compiled, root `StateGraph`
to one trusted interactive run UUID. The graph's thread is that UUID and its
namespace is the empty string. Use `invocationConfig()` for the initial input
or a current-state read, and `invocationConfig(checkpointId)` with the exact
current checkpoint for a resume. Invoke the compiled graph through
`runWithAgentPrivacy` with synchronous durability. Read a pause with the
privacy guard and `getState`, then pass a verified scalar decision to
`Command({ resume: value })`. The pinned runtime supplies a null-task resume
write and records the consuming task's answer with its output. The task can
run again from its beginning after an interrupt.

The graph producer supplies trusted node names, channel validators, the
interrupt payload validator and the scalar resume validator at construction.
Use strict, non-transforming Zod schemas for data the graph needs after
restart. Put only that data on persisted channels. Supply authority, sessions
and capabilities separately through the worker. The saver retains no runnable
options, caller metadata, callbacks, session, bearer or executable objects.
Version 1 supports plain state, start and named branch channels, an interrupt
without an embedded response schema, and at most one unresolved interrupt
per scalar resume. Keep effects behind independent live approval and
authority checks.

## Encrypted journal binding for T27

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
authorization. Serialize whole graph invocations across workers for a run.
The saver orders its own append calls and stops appending after a failure.
The journal revision guards storage against concurrent writers. Coordinate
resume with the writer and independently verify that the requested decision
is still pending and bound to the current checkpoint before invoking nodes.
An append failure requires fresh recovery before retry. A stale checkpoint
ID fails before the graph can use it as a resume point.

## Version 1 records

Each append is compact ordinary JSON with `version: 1`, the zero-based
protocol `position`, `thread` and `namespace`. Checkpoint records contain the
pinned version 4 state, the previous checkpoint ID or null, and metadata
limited to source, step and empty parent namespace mapping. Checkpoint
lineage is linear and the appended head is current regardless of clock
skew. The saver reads only the current checkpoint by ID and lists history
newest first with parent pointers.

A write record contains the checkpoint and task IDs, the pinned serialized
task path and the ordered channel/value pairs. Replay sorts by task path,
task ID and pinned write index. Exact repeated checkpoint and write values
are idempotent. Conflicting values and writes newly addressed to an earlier
checkpoint fail. Unknown fields, malformed values and legacy or constructor
formats fail. The inherited serializer and delta history operation fail
closed. This format has no graph forks, deletion, filtered history,
subgraphs, dynamic sends, error payloads or delta channels.

A record has at most 64 KiB of UTF-8, 4,096 visited values, depth 16, 128
members per collection, 8,192 UTF-16 code units per string value and 32
writes per batch. The prefix is limited to 128 records and 2 MiB of UTF-8.
Excess history fails recovery, including when the current checkpoint alone
would fit. No environment variables or dependencies were added.
The existing LangGraph 1.8.1, LangGraph Checkpoint 1.2.3 and Zod packages
retain their existing licences.

[Pinned runtime loop](https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/loop.ts) ·
[Pinned saver interface](https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph-checkpoint%401.2.3/libs/checkpoint/src/base.ts) ·
[Worker journal](agent-journal.md) · [Runtime privacy](agent-privacy.md)
