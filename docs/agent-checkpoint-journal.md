# Encrypted worker checkpoint journal

Create the private checkpoint journal in the worker with
`createInteractiveCheckpointJournal(agentJournal, session, signal)`. Supply
the existing encrypted worker journal and the original interactive grant
with the initiating user's current bearer. The signal governs the lifetime of
the binding. Each read or append has a ten-second operation deadline.
The journal uses the worker's existing Supabase origin, identity verification,
service credentials and wrapped company key resolver.
[Worker run journal and configuration](agent-journal.md)

A read authenticates the full committed run history through the T60 manifest
and T17 envelope checks. The returned revision is the last committed sequence,
including audit events. The records array contains only checkpoint events in
commit order. After checking the record count, the journal reads contiguous
checkpoint pages, checks the byte limits and decodes fatal UTF-8. It clears
every plaintext buffer in each page, including on failure and cancellation.
After decoding, it reauthenticates the complete prefix and checks that the head
and event references still match. Any failure discards the result.
The T66 saver validates record contents, thread, lineage and pending writes.
[Checkpoint format and limits](agent-checkpoint-format.md)

An append checks the entire revision and the count and byte limits. It reserves
space for the new event within T60's full-history limits of 256 events and
64 MiB of ciphertext characters, including interleaved audit events. It seals
the payload at the exact next sequence under the checkpoint purpose and clears
the UTF-8 buffer before dispatch. The database sequence check allows one writer
to commit at that sequence. The worker verifies the committed sealed receipt
before returning. After an unavailable reply, it recovers authenticated
history. If the seal is already in the prefix, it confirms that exact event.
If the prefix is unchanged, it may dispatch the same sealed record once more.
A competing write or an outcome that still cannot be verified fails the call.

After a failed append or a process restart, use a fresh saver and read the
authenticated prefix before deciding which records still need to be appended.
A durable checkpoint can be recovered from that prefix even if the worker
never received the append reply. The binding stores no local recovery state,
and callers supply current authority again after a restart. The revision
describes a confirmed snapshot. T27 coordinates graph invocations across
workers and applies the separate approval and privacy checks before dispatch.

T58 can use `createCheckpointJournal` with equivalent prepare, append,
confirm, recover and read operations already bound to an exact live job lease.
The interactive constructor uses T17's session verification for its own
operations. The shared checkpoint binding requires each backend to enforce
its grant, stable authenticated recovery and durable append confirmation.
For an append, recovery accepts the prospective plaintext byte count and checks
that one more sealed event of that size fits in the recoverable history.
An ambiguous dispatch is represented by the journal's `unavailable` error.

No new configuration variables or dependencies are required. The worker and
its checkpoint binding use AGPL-3.0-or-later. The existing Zod dependency uses
the MIT licence.
