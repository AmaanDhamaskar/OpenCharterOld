# Interactive worker run journal

The private adapter in `apps/worker/src/agent/journal` writes run inputs, tool
requests, tool results, outputs and checkpoints to migration 04100's immutable
history. It accepts the interactive run ID and exact task, workspace, actor,
company, membership ID and six-digit membership version from a trusted worker
caller. Supply the initiating user's current bearer. The worker verifies the
bearer against Supabase Auth, rejecting duplicate JSON members in the Auth reply
before accessing the history RPCs or company key. It matches the bearer to the
actor, checks its expiry and passes only the actor, authenticated role,
non-anonymous flag and session ID to the history RPCs. Those RPCs lock and
recheck live authority against the original run.
[History RPCs](agent-history.md) · [Run authority](agent-run-authority.md)

## Configuration

Create the journal inside the worker with the deployment's verified Supabase
origin, public key and service-role JWT in `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Use HTTPS or
the loopback HTTP origin of a disposable local stack. Keep PostgREST in
commit-only mode and verify this on the configured gateway before activation.
The adapter requests commit mode, rejects rollback or conflicting preferences
and confirms the write through a separate read.

Pass the existing company key wrapper from `loadMasterKey()` and a trusted
`readWrappedCompanyKey(companyId, signal)` resolver for the pre-provisioned
company key. Bind the resolver to the same deployment and the exact supplied
company ID. Unwrapping authenticates the company ID. The worker clears
unwrapped keys and temporary plaintext it owns. Callers own the input and
returned plaintext buffers and clear them after use.
[Key wrapping](decisions/0003-company-key-wrapping.md) ·
[Agent encryption](decisions/0020-agent-encryption.md)

## Append and recover

1. Use the next sequence in the authorized run. Call `prepare` with that
   sequence, the purpose selected by the trusted producer and the raw payload
   bytes. The worker allocates the payload UUID, prefixes the bytes with the
   four-byte big-endian sequence and seals them for the exact company, run,
   payload and purpose. The sequence prefix is checked and removed on open.
2. Keep the returned sealed record in the trusted caller's durable recovery
   state before calling `append`. Treat this record as private. Keep the
   user's access token, company key and original plaintext out of recovery
   state. The worker checks the seal, then checks bearer expiry and the
   operation deadline again after serializing the request and before opening
   the connection. A receipt is accepted only after a separate read returns
   the same event, ciphertext and creation time.
3. After an ambiguous response or a process crash, retry the same sealed record
   under the same live grant. For a terminal run or read-only recovery, call
   `confirm` with the same sealed record. It checks that this exact event is
   durable and authentic. An unsuccessful confirmation leaves the outcome
   unresolved. Keep the original sequence, payload UUID, purpose and ciphertext
   for any retry. Generating a new event for that sequence can conflict with
   the committed write.

## Read history

Pass `read` one to four contiguous expected references from the trusted
caller's recorded history. Each reference has `sequence`, `payloadId` and
`purpose`. An omitted, extra or reordered row fails the entire page. The worker
rejects duplicate JSON members at any level in RPC receipts and history. It
checks that each wire number is written as a safe decimal integer before
parsing. The adapter uses the caller's expected purpose and payload ID with the
verified company and run to authenticate each payload. A fresh exact grant check
precedes returning plaintext. The server caller checks current source
permissions before using the contents or disclosing them to a user.

The history RPC has no independent high-water mark. Recovery therefore needs
the original sealed record or the caller's trusted event references. The
adapter allows up to eight MiB minus the sequence prefix per plaintext, four
records per read and ten seconds per operation. Callers can give a shorter
deadline at construction and supply an abort signal for each operation.
Every successful operation checks bearer expiry and the monotonic deadline
after validating the result and finishing synchronous cleanup. In particular,
`prepare` clears the temporary plaintext frame before its final check.
Errors have fixed codes and messages.

There are no new dependencies or environment variables. The worker, core and
signing code use AGPL-3.0-or-later. The existing Zod dependency uses MIT.
