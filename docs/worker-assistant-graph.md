# Private worker assistant graph

Create the private `createWorkerAssistant` entry point with the worker’s
Supabase environment, company key wrapper, trusted
`readWrappedCompanyKey(companyId, signal)` resolver and offline financing
interpreter. Pass the authenticated transport’s exact accepted registration
separately from the T39 request bytes. The registration includes the original
Auth session ID, a current bearer for that session and any independently
accepted Compliance selection. Keep the registration in server memory and
obtain it again from trusted context on restart.

The worker verifies the bearer and current membership for the registered
actor, derives its own T02 grant and confirms the active run through T07.
The exact command limits reader provisioning, including the Equity revision
and Compliance filter. Closure is rejected at this entry point. The T22
reasoning handle receives only T28’s selected question or measure and cutoff.
A disabled model leaves reads on the deterministic path. An unavailable
configured handle fails closed. Financing calls the offline interpreter and
returns editable terms that require confirmation.

Use `mode: "start"` for a new registered run and `mode: "recover"` for a
still-active run with checkpoints. Carry the connection’s cancellation signal
through both modes. The worker bounds the invocation to at most 30 seconds.
Invalid registrations and unavailable setup fail with fixed codes before
streaming. Once the graph starts, the callback receives up to three T39
progress frames and a single validated final frame. A disconnected consumer
receives no final frame. The route keeps its independent T82 check before
releasing a read result.

Each invocation uses one T78 owner for T27 checkpoint access, T93 large-result
storage and the graph’s final verification. The worker rechecks cited ledger
rows, current cited vault page pins and Compliance revisions under that owner.
Partial evidence keeps its T39 coverage status. The worker serializes the
validated T39 request in schema field order. A completed checkpoint can
recover when the same registration is rebuilt with reordered properties.
Changed request values or a changed Compliance selection fail recovery.
A recovered completed checkpoint skips model and skill dispatch and repeats
current authorization and citation checks. Large results use the original
encrypted tool-result frame. A missing or changed reference fails closed.
The worker returns data after the guard confirms terminal success. Unconfirmed
settlement withholds the result. A terminal run rejects a new invocation.

Use the existing [journal setup](agent-journal.md), verified
[invocation gateway](agent-invocation-guard.md),
[reader settings](agent-readers.md) and [model settings](agent-model-settings.md).
Credentials, invocation state and wrapped key material stay in the private
worker adapters. The worker and OpenCharter packages use AGPL-3.0-or-later.
The existing LangGraph, LangChain Core, LangSmith and Zod dependencies use MIT.
This integration adds no dependencies or settings.

## Journal key provisioning

The private route uses a worker-only `WORKER_AGENT_WRAPPED_COMPANY_KEYS`
configuration value. Set it to a JSON object whose property names are company
UUIDs and whose values are the companies' existing wrapped key envelopes.
Provision the matching envelopes from the deployment's trusted secret store.
The worker authenticates every configured envelope against its company UUID
and the configured `APP_ENCRYPTION_KEY` before activating the route. Restart
the worker with updated envelopes when rotating the master key. An invocation
without a key for its exact company fails closed.

Migration 00700 revoked the service role's direct access to
`public.company_keys`. The original route tried to read the table through
PostgREST after acquiring the run. The initial manifest could still describe
an empty running journal, but the first checkpoint could not obtain its key
and the assistant returned unavailable before accepted progress. The worker
now opens its configured envelope locally. The same PostgREST role continues
to use the existing grant-bound invocation and journal RPCs.

Hosted verification keeps the direct table denial in place and runs the
model-disabled assistant with a real Auth session, current membership and
registered Vault requests. It checks exact page evidence, a missing-evidence
result, independently committed encrypted checkpoints, terminal status and
released ownership.
