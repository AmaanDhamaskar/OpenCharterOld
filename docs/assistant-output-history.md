# Encrypted assistant output history

Create the private `createAssistantOutputHistory` capability for each assistant
invocation. Supply the worker's T17 journal, T78 guard, current bearer session,
original Auth session ID and exact registered T39 request. Take the request and
session ID from trusted registration. After restart, use a new capability with
the same registration and current credentials for that Auth session.

Pass `outputStore` to the T28 graph. In the T27 exclusive adapter, call
`history.exclusive(binding, signal, work, finish)` with the exact session.
Within its owned callback, run T27's work and then call
`invocation.complete(state)` before returning. Use the result of completion to
select the terminal status. T28 releases the final frame after T78 confirms
settlement. [Assistant graph integration](assistant-graph.md) ·
[Invocation guard](agent-invocation-guard.md)

T28 keeps frames up to 36,000 bytes inline. It sends larger frames through the
T39 limit of 128 KiB plus the terminating newline to this store. The store
verifies the full T39 final frame and its SHA-256 digest. It seals the exact frame
as an existing `tool-result` event with a format marker and a digest binding the
original Auth session ID and full registered request, including the command.
T17 binds the envelope to its company, run, purpose, sequence and payload
identity. The graph checkpoint keeps the sequence, payload UUID and frame
digest. Reviewed citations and partial coverage survive recovery intact.

Writes check the authenticated run history for an identical committed result and
check capacity for one more event before sealing. A lost append reply triggers an
independent authenticated read. If the record committed, the store confirms the
same seal. If history remains unchanged, it retries the same seal once. A fresh
invocation can reuse an identical committed record after an interrupted reply.
The store withholds the result if history, request, frame digest, purpose or
location fails verification. Each operation has a ten-second deadline within the
graph and invocation deadlines. Malformed bearer claims produce a fixed denial
error. The store rechecks ownership, cancellation and the deadline before
returning a result to the graph. It clears the plaintext it owns, including any
copy withheld at the handoff. The graph still checks access to cited resources.

The store uses the existing journal and invocation settings, including the
wrapped company key and verified commit-only gateway. The T60 history limits of
256 events and 64 MiB of ciphertext characters also cover these tool results.
T66 checkpoint limits and T74 checkpoint journal limits still apply. The worker
code uses AGPL-3.0-or-later and adds no dependencies. Test fixtures use synthetic
citations, the production encrypted journal and guard, and a loopback gateway.
[Journal configuration and limits](agent-journal.md) ·
[Checkpoint limits](agent-checkpoint-journal.md)
