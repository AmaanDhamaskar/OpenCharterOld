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

Pass the existing company key wrapper from `loadMasterKey()`. The interactive
adapter uses migration 05210's service-only `resolve_agent_run_journal_key`
RPC with the authorized run, original grant and verified session. The live
invocation can initialize a missing key on the first checkpoint. A separate
authorized read must confirm the same stored envelope before sealing.
The key RPC accepts exact integral JSONB versions with trailing fractional
zeros, such as `1.0`. Journal event and manifest receipts require canonical
wire integers. Unwrapping authenticates the company ID. The worker clears
unwrapped keys and temporary plaintext it owns. Callers own the input and
returned plaintext buffers and clear them after use.
[Journal key RPC](agent-journal-keys.md) ·
[Key wrapping](decisions/0003-company-key-wrapping.md) ·
[Agent encryption](decisions/0020-agent-encryption.md)

## Append and retry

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

## Recover after restart

A fresh worker calls `recover(session, signal)` with the exact original run
binding and the initiating user's current verified authority. Recovery needs
the current session and the stored company key for any committed events.
The adapter reads the key through the authorized RPC. Recovery also works
for empty and terminal runs and for committed events whose append response
was lost. [Journal manifest](agent-journal-manifest.md)

The worker pins the manifest's committed head and checks every descriptor in
sequence. For each page it reads the corresponding encrypted events,
authenticates their payload IDs, purposes and embedded sequences against the
authorized run, and clears temporary plaintext and the unwrapped key. A
final authorized manifest read confirms the committed head. Recovery returns
`committedLastSequence`, the final `runStatus` and ordered `references`.
An incomplete or inconsistent page, a changed head or a failed seal closes
the operation with `unavailable`. An append during recovery requires a fresh
recovery attempt. The confirmed head describes the final manifest snapshot.

For T27, use the recovered prefix to locate the latest checkpoint and pass
its verified reference to `read`. Propagate recovery failures before choosing
a checkpoint. Validate the checkpoint format and recheck run and action
authority before resume. An active run can change after the final snapshot,
so coordinate resume with the writer and check the recovered head before
using the checkpoint. For T50, use the verified references to read the
authorized history in order. Recheck current source access and select only
authorized fields before disclosure. Clear returned plaintext after use.

The adapter allows up to eight MiB minus the sequence prefix per plaintext and
four records per read. A recovery is limited to 256 events and 64 MiB of
Base64url ciphertext characters across all pages. Before decoding a history
page, the worker caps the response body at the remaining ciphertext
allowance, up to the per-page ciphertext maximum, plus 1 KiB per expected row
for JSON structure, metadata and the rest of the encryption envelope. It
checks both allowances before authenticating the page. Across recovery,
history bodies accepted for decoding total at most 64 MiB plus 256 KiB.
Manifest replies have a separate 2 KiB limit each. Excessive histories fail
with `unavailable` and release no references.

Every operation has one deadline of at most ten seconds. Callers can supply
a shorter deadline at construction and an
abort signal for each operation. Successful operations check bearer expiry
and the monotonic deadline after result validation and synchronous cleanup.
Errors have fixed codes and messages.

There are no new dependencies or environment variables. The worker, core and
signing code use AGPL-3.0-or-later. The existing Zod dependency uses MIT.
