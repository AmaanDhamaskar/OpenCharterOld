# Private worker closure proposer

The worker adapter in `apps/worker/src/agent/proposals` records a proposal for
one existing manual Compliance obligation and one exact version of a
nonprivileged Compliance evidence document. T13 owns proposal storage and
resource checks. The adapter submits one fixed effect, `close_obligation`,
for later human review. A receipt confirms that the proposal was submitted.
Resolve its current status through the authorized decision and execution paths.
[T13 storage](agent-actions.md) · [Run authority](agent-run-authority.md)

## Trusted caller contract

1. Establish the user interaction independently of the model. Use the verified
   user session, the authorized interactive `compliance_close` run, the exact
   current Core grant, the obligation ID and revision from the authorized
   display, and the evidence document and version explicitly selected by the
   user. Keep any suggestions separate from the deliberate selection.
2. Call `prepare(grant, input)` in the private worker. Provide `runId`,
   `sessionId` from the verified originating session, `displayedObligation`
   with its ID and revision, and `selection` with the matching obligation ID
   and exact evidence pair. Core validates the grant and selection. The worker
   generates the request UUID and returns the frozen request binding.
3. Save that complete binding in trusted, private recovery state before
   dispatch. Keep the bearer credential out of recovery state. Restore the
   binding from that same state after restart. Treat any supplied IDs,
   revision, grant, session or recovery state from the model or an
   unverified source as untrusted. The caller verifies provenance,
   authorizes the display, and controls all entry points to the adapter.
4. Call `submit(grant, prepared, userBearer, signal)` with the current Core
   grant for the same run and the initiating session's current bearer.
   The worker independently verifies the bearer through Supabase Auth and
   checks the exact run and live grant through `read_agent_run`.
   `propose_obligation_closure` locks and rechecks run, grant, session,
   obligation and evidence on each dispatch. Only the fixed proposal RPC
   receives service credentials and the minimal verified session claims.

## Confirmation and recovery

The service transport sends two independent requests with identical
arguments on separate connections. The adapter requires an exact T13 receipt
from each, with the same original action ID and database timestamps. It
checks the 24-hour expiry with microsecond precision. T13 binds the request
UUID and originating session during dispatch. The database receipt has no
request UUID or session field, so the adapter links the confirmed receipt
to the request it submitted. A fresh Auth and exact run authority check
precedes release. Every operation has one monotonic deadline of at most
ten seconds and accepts cancellation.

After a lost response, restart, timeout or other ambiguous outcome, keep
the original binding and retry it with current authority from the original
session. The first request may have committed. A retry can create a
previously unrecorded proposal or confirm the original proposal. Both
successful responses must agree before the worker releases a receipt.
Concurrent deliveries each require confirmation. An inaccessible, expired
or conflicting submission remains unconfirmed. A different selection needs
a new deliberate interaction and a new prepared request. The adapter cannot
recover through a different session, run or grant.

## Deployment

Construct the adapter inside the private worker with
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY`. Use the deployment's bare HTTPS origin or
literal `127.0.0.1` HTTP for a disposable stack. The same deployment must
serve Auth and both RPCs. Keep the worker and database clocks synchronized
and use PostgREST commit mode. Verify the effective gateway configuration on
a disposable deployment. The adapter requests `tx=commit`, rejects rollback
and ambiguous response headers, and still requires an independent retry.
[PostgREST transaction configuration](https://docs.postgrest.org/en/stable/references/configuration.html#db-tx-end)

Report only the fixed error codes and messages. Keep raw responses,
credentials, claims, request bindings and receipt details out of logs.
The tests use fictional data against an isolated loopback HTTP server.
The adapter adds no dependencies or environment variables. The code uses
AGPL-3.0-or-later and the existing Zod dependency uses MIT.
