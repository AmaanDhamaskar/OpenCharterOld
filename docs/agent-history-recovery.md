# Recover interactive history after restart

T106 calls `recoverInteractiveAgentHistory` from the private worker. Supply
the independently verified T105 registration as the original T39 binding
and Auth session ID. Normalize the saved grant timestamp to UTC with six
fractional digits. Bind the injected T17 `recover` and `read` operations
to the verified viewer and the exact registered run. A current viewer
session can differ from the original invocation session.

Recovery authenticates one bounded T60 prefix. It recovers the exact T88
canonical request and accepted Compliance selection, or reconstructs the
closure command from T91's initial checkpoint. It checks the saved request
against the independently verified registration and gives T104 every
checkpoint and its original journal sequence. An empty checkpoint prefix
supplies only the private head and run status. An interrupted prefix may
supply a proposal and pause or an unfinished assistant projection. The
original session supplies the T93 context for external frames. Recovery
authenticates every referenced external frame against that session and the
pinned sequence, purpose and payload ID, including for interrupted or
failed graphs. Result evidence still requires completed graph verification.

T92 output records preserve the root action, event reference and replacement
outcome identities for independent receipt verification. The journal can
contain a replacement outcome while the original graph is still paused.
If the root has a recorded outcome, its status must be `edited`.
The private worker treats both the journal run status and the graph
projection as evidence. T106 checks current authority, resource eligibility,
committed outcomes and audit before releasing history.

The read uses the existing authenticated journal limits, T66 record and
prefix bounds, T93 frame bounds and a ten-second recovery deadline. It
checks the same head and references again before handing back the private
projection. A changed head or status, invalid data, or cancellation fails
with a fixed error. Recovery clears its plaintext buffers and uses only
read operations. It needs no key initialization or new configuration.

OpenCharter code is AGPL-3.0-or-later. The existing Zod dependency is MIT.
There are no new dependencies.

[Journal recovery](agent-journal.md) · [History binding](agent-history-access.md) ·
[History projection](agent-history-projection.md) · [Decision continuation](decision-continuation.md)
