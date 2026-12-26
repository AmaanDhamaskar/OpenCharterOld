# Private worker assistant graph

Create the private `createWorkerAssistant` entry point with the worker’s
Supabase environment, company key wrapper and offline financing interpreter.
The journal resolves the wrapped key using the authorized run binding.
Pass the authenticated transport’s exact accepted registration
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

## Journal keys through PostgREST

Migration 00700 revoked the service role's direct access to
`public.company_keys`. The old route could acquire a run and confirm an
empty manifest, then fail to obtain the wrapped key for the first checkpoint.
Migration 05210 gives the worker a service-only resolver bound to the company,
run, actor, exact membership version and verified Auth session.

The first checkpoint can initialize a key using the live invocation and a
fresh wrapped candidate. The worker confirms the returned envelope through a
separate read before use. An existing Vault envelope wins. PostgreSQL can
retain up to 16,383 trailing fractional zeros in each JSONB key version, so
a valid envelope can exceed the former 1 KiB response cap. The key RPC
accepts exact integers such as `1.0` within a 33,792-byte total response cap.
Journal receipts still require canonical integer tokens.

Recovery reads use the current authorized session and request the stored
envelope, including for a terminal run viewed by the same actor from a later
session. Sensitive history release still requires the separate audit and
confirmation.

Deploy migration 05210 and keep the existing `APP_ENCRYPTION_KEY`, service-role
credential and verified commit-only gateway settings. The existing dependencies
and licences apply. The hosted probe verifies direct table denial,
a new key on a company with no key, encrypted checkpoints, a cited answer
under a stored key with 16,383 fractional zeros in both versions, missing
evidence, and authentication of terminal journal data from a later Auth session.
See [journal keys](agent-journal-keys.md).
