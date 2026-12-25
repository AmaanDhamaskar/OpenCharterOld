# Private interactive history projection

The worker can call `projectInteractiveAgentHistory` from the Node entry of
`@opencharter/agent` to read a T28 assistant graph or a T29 closure graph.
Pass the trusted original T39 binding, the exact registered request bytes
used by the graph, the original Auth session UUID, and the registered T81
Compliance selection when applicable. Recreate the T88 canonical request
encoding from trusted registration when recovering an assistant run.
Supply the complete, authenticated T60 prefix as its committed revision
and an ordered list of T66 checkpoint-purpose payloads with their original
journal sequences. An empty checkpoint list is valid before initial
dispatch. Authentication, ownership of decrypted data and prefix stability
belong to the worker supplying this input.

The projection checks T66 size, record, checkpoint and write lineage, then
checks the fixed order of graph phases and the state carried forward by
each task. It verifies the root PULL task identity from the pinned
LangGraph scheduling rule using the available trigger, seen versions,
checkpoint and step. This detects a substituted approval task and
terminal state with outstanding work. A durable task batch can appear
before the child checkpoint. In that case the account preserves the saved
phase and marks graph completion as pending. The result contains the
parsed original request, including its command and exact grant binding.
It excludes the raw checkpoint, model configuration, callback data and
internal coverage strings. User-facing T39 coverage and citations stay
with the verified result.

For a large result provide `readExternal` using the worker's read-only
authenticated journal. Match the supplied company and run, full snapshot
revision, exact `tool-result` purpose, sequence and payload UUID. Return
the authenticated reference and caller-owned plaintext including the
T93 header. The projection checks that the reference predates the durable
outcome write and that the header binds the original Auth session and
canonical full request, including the command. It checks the frame size,
digest and exact T39 binding through EOF and clears the returned plaintext.
No invocation owner, append capability or model is needed. Use the same
cancellation signal while acquiring the snapshot and the external event.
Malformed input fails with a fixed error and a cancelled read yields a
fixed cancellation error.

## Worker checks before release

Treat every field of the projection as private until T106 checks the
exact original grant, present authority, current head, and applicable
document, evidence, obligation or ledger eligibility, including reviewed
citation identities. A selected route does not establish a tool ran.
A verified graph result does not establish T78 settlement. Check
committed run state and audit the authorized read separately. A graph
with a pending result or a denied verification carries no result evidence.

A proposal and its pause describe the original requested action. The
pause alone supplies no decision or execution. The saved decision ID
only identifies the answer to that task. Verify its review, deciding actor,
job, status, authority, expiry and lineage independently in T92/T101 and
the durable decision and settlement receipts. Before reporting execution,
verify the T26 receipt for the exact action, decision, evidence versions
and incremented obligation revision. Edits close the original action.
Resolve the replacement chain, separate reviews, decisions and job
settlements from independent live receipts, including T92's replacement
output journal. A replacement never answers the original pause.

The worker uses existing T60/T66/T93 limits and configuration. The change
adds no dependencies or configuration variables. OpenCharter code uses
AGPL-3.0-or-later, and the existing LangChain Core and Zod dependencies
use MIT.

[Checkpoint format](agent-checkpoint-format.md) ·
[Encrypted assistant output](assistant-output-history.md) ·
[Decision continuation](decision-continuation.md)
