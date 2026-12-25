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

## Disposable gateway verification

Migration 00700 revoked the service role's direct access to
`public.company_keys`. The private route attempts that table read after
acquiring the run. The journal can verify an empty manifest, but the first
checkpoint cannot acquire the wrapped key through that lookup. The private
route needs a shared, authority-bound resolver before interactive requests
can complete in production.

The disposable Auth and PostgREST probe retains the table denial and injects
the fixture's exact wrapped key through the existing private resolver
interface. The model-disabled assistant then verifies an exact Vault citation
and returns an incomplete result for missing evidence. Independent database
connections confirm the checkpoint sequence and ownership release. Fixture key material stays in the disposable test process, and the service-role table restriction remains in force.
