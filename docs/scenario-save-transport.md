# Private scenario save transport

The signed-in web server can submit one confirmed save to the worker with
`POST /equity/scenarios/save`. Keep the listener private and forward the original Supabase
bearer only from the server. The request uses the bounded
[T124 save contract](scenario-save-handler.md). The worker rechecks the live workspace and grant,
recomputes the simulation and reopens the committed scenario under the same caller before
replying. The web server verifies the response against the request and performs its own audited
reopen and authority check before returning the ID. The operation leaves the Equity ledger
unchanged.

The worker response binds the fixed outcome to the SHA-256 of the exact JSON request bytes.
A saved response includes the scenario UUID. Both directions use the private uncached HTTP/1.1
transport. Use HTTPS across hosts or literal `127.0.0.1` for HTTP. A proxy must preserve explicit
content lengths, leave compression disabled and close the response stream cleanly, including an
authenticated TLS shutdown over HTTPS. The web client enforces deadlines, propagates cancellation
and sends one POST per invocation. Diagnostics contain fixed statuses.

## Calling from T44

1. Obtain the actor and exact membership version from the authorized server selection. Keep the
   selected revision as an exact decimal string, including for hypothetical openings. Generate
   a version 4 UUID with the server's `crypto.randomUUID()` once per intent and preserve it along
   with the name, original envelope, revision and actor across resubmission or recovery.
2. After explicit confirmation, call `savePrivateScenario` from server code in
   `apps/web/lib/equity/scenario-save.ts`. Pass
   `{ actor, submissionId, confirmed: true, revision, name, envelope }` and an optional abort
   signal. The actor fields are `companyId`, `userId`, `membershipId` and `membershipUpdatedAt`.
   Derive this data from the verified selection and bind the form to the original intent on the
   server. A separate duplicate requires a fresh confirmation and submission ID.
3. Use the ID on `saved`. Surface the fixed denials and conflicts separately from an
   `ambiguous` result. On an ambiguous result, retain the intent and offer an audited read from
   [the private scenario list](private-scenario-reader.md). For a candidate selected from the list,
   call `recoverPrivateScenarioSave(intent, candidateId, signal)`. A `matched` result verifies
   that the original grant can still open a copy with the exact name, revision and inputs.
   Identical copies can belong to distinct submissions because the list and reopen RPCs do not
   expose the submission UUID. An `unconfirmed` result keeps the outcome unresolved. Recovery
   performs a read and can succeed even when the worker is unavailable.
4. Preserve the same intent UUID if the user explicitly confirms another attempt. A changed
   baseline requires a fresh confirmation. Keep bearer credentials and detailed responses on the
   server.

## Activation and verification

Configure the web server's existing `VAULT_WORKER_ORIGIN`. The worker requires
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and the legacy
`SUPABASE_SERVICE_ROLE_KEY`. The service-role credential stays on the worker, which supplies it
only to the restricted save RPC in this path. Auth, workspace checks and audited reopens use the
original caller's bearer. Activate saves with `WORKER_EQUITY_SCENARIO_SAVE_ENABLED=1` on the worker.
This is independent of posting, holder and vault operations.

Before activation and after gateway changes, verify effective `db-tx-end=commit`
(`PGRST_DB_TX_END=commit`) on each PostgREST instance serving these operations. Follow the
[commit-only gateway procedure](scenario-security.md#deployment-and-verification) on an isolated
project. Confirm a fictional save in a separate database session. Open it twice through the
gateway, once normally and once with `Prefer: tx=rollback`, and verify both corresponding audit
entries independently. The disposable T112 harness runs this check, repeats the original
submission and checks that tenant and grant denials leave the ledger untouched.

There are no new dependencies. Code and tests are licensed under AGPL-3.0-or-later.
