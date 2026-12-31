# Commit explicit electronic consent

[Migration 05750](../supabase/migrations/20261201005750_signing_electronic_consent.sql)
records one affirmative electronic consent for the exact signer assignment on
the approved review. It preserves the ordered assigned document IDs, versions
and access grants, the review commitment, consent version, verified signer
and contact version, original verification, and committed disclosure. It
writes the receipt and one `consented` event together. The event uses the
assignment as its recipient principal. T10 supplies its sequence and UTC time.

## Private worker exchange

The private T235 worker consumes the exact admitted request once. On a
qualified original commit, it returns HTTP 200 with the exact body
`{"status":"recorded"}` and private no-store headers. It returns the fixed
private HTTP 400 response for an unavailable or uncertain outcome. No
response carries a cookie, credential, identifier, receipt or document.

1. Admit the original [T230 consent request](signing-disclosed-requests.md)
   with version `1` and literal `accepted: true`. Keep the request, guest
   credentials and proofs in worker memory. Generate a fresh operation UUID
   in the authenticated credential worker.
2. On the qualified Read Committed transaction, call
   `prepare_signing_electronic_consent` with the tenant, origin, active proof
   generation, flow, active credential key version, authenticated principal,
   verified session, workload and request deadlines in epoch milliseconds,
   operation UUID, and `{"command":"consent","version":1,"accepted":true}`.
   T233 retains the live T206 authority locks and resolves the exact
   committed T224 disclosure. The projection binds the T229 receipt,
   reviewed selection, verified signer, current T10 checkpoint and
   original backend, login, execution role and transaction.
3. Read the authoritative review and complete receipt and journal inputs
   through the same qualified transaction. Verify T79 and T231
   independently and require the selected signer to be eligible and have
   no pending consent. Another parallel signer's pending consent can be
   present. Read the exact committed T224 disclosure independently on the
   same qualified transaction and match its audit and journal prefix to
   the locked projection. Authenticate the admitted session, tab and
   separate T229 consent proof against that receipt and the exact reviewed
   order and versions of the documents. Use the original prepared frame
   to build the verdict. Extend `proofCheck` with
   `verified: true`, the independently verified `review`, `journal`,
   `signer`, `disclosureOperationId` and `selection`, and
   `stageResult: "individual-signing"` and `eligible: true`. The worker
   supplies its verdict in the same transaction as preparation.
4. Call `finish_signing_electronic_consent` with the original arguments
   and the exact verdict. The function reruns T233, checks the entire
   original scope and checkpoint and rejects prior consent or consent
   history for the assignment, including submissions from other sessions.
   A deferred guard rejects unfinished preparation. Finish checks T87
   integrity inside its protected block: the native receipt constraints
   are immediate, and it forces the named
   `opencharter_private.signing_code_entry_current_no_pending_commit` guard
   before restoring that guard to deferred. The separate
   `opencharter_private.signing_electronic_consents_check_commit` trigger
   stays queued for commit. Finish checks the current review and exact
   journal head with the execution role in force. The deferred invoker
   checks the strict deadlines, login, backend and transaction using the
   receipt under the restored execute-only login. Any failed check rolls
   back the receipt and event together.
5. Validate the tentative finish reply in worker memory and send `COMMIT`
   as the next SQL command on the same connection, or `ROLLBACK` on
   rejection. The fixed sequence leaves the deadline trigger deferred
   through commit. Apply T87's early check only to specifically named
   integrity constraints in the protected finish call. In particular,
   `SET CONSTRAINTS ALL IMMEDIATE` or an immediate check of the deadline
   trigger after finish is rejected. Qualified guest entry points reject
   further commands in the same transaction once finish succeeds.
   The qualified driver handles a commit failure under the same fixed
   diagnostic rules as a statement failure.

Finish returns a tentative `recorded` reply with the original operation
ID, receipt ID, evidence ID, UTC event time and exact new journal
checkpoint. The worker must match the original exchange, check the bounded
reply and confirm the transaction through the qualified T113 connection
before reporting success. The worker reconstructs the T10 event digest
from the authenticated predecessor, exact signer assignment, review
commitment, evidence ID and event time. It matches that transition and the
tentative reply to the result attested by the original backend and
transaction with the exact `COMMIT` tag and idle `ReadyForQuery`. It
checks deadlines through acknowledgement and discards custody on every
exit. An ambiguous outcome needs separate qualified recovery for the
original exchange. The worker performs one attempt.

## Separate signature confirmation

Consent leaves the individual signing stage in place. A later signature
needs live authority, a current verified session, an independently confirmed
signature command, and the exact committed T116 consent projection and
T10 event. Verify the consent's signer, notice version, acceptance, review
commitment, assigned document versions and disclosure against the current
authorized review and verified session. Authenticate the T231 checkpoint
and require the exact receipt and evidence before using that consent.
Document preview, download, signature, completion and publication each
require their own authorized operation.

The invoker functions and forced-RLS receipt table are private. The private
worker accepts a qualified adapter contract. Live workload authorization,
least-privilege roles, typed database binds and reads, and transport
qualification are required before wiring the adapter to a deployed service.
The existing signing key, clock and session profile applies. The worker
adds no settings or dependencies. The repository's AGPL-3.0-or-later
licence and the existing MIT licence for Zod apply.

[Disclosed command locks](signing-disclosed-lock.md) ·
[Committed signing stages](signing-stages.md) ·
[SQL diagnostics](signing-sql-privacy.md#required-write-boundary)
