# Worker model metering

The private worker calls `createSupabaseGuardedModelCall` with the original
[validated settings](agent-model-settings.md), a trusted model task and the interactive run
session. Pass the run UUID, the actor, company, membership UUID and six-digit membership
version, task, workspace and the actor's current bearer in the session. Prepare the provider
attempt with the same settings and model task. A route requires verified per-attempt billing
ceilings for the full request and response. Token counts use whole tokens and cost uses
whole USD micros rounded up.

Use the configured `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY`. The origin uses HTTPS or a disposable local stack on loopback.
Use a PostgREST gateway that commits RPCs. The worker requests commit mode and rejects
rollback preferences, incomplete bodies, partial pages and duplicate JSON members. The
worker verifies the bearer with Supabase Auth before every RPC and uses only the actor
UUID, authenticated role, non-anonymous flag and session UUID in its service-role requests.
The worker checks local expiry and the operation deadline before sending each request.

Generate and persist a worker-owned call UUID for each planned attempt. Reuse that UUID on
recovery and retries. The guard sends the T10 accounting parameters and verified claims
to the fixed T10 procedures. Receipts use exact decimal integers within the safe integer
range. Larger reported costs within PostgreSQL's bigint range are sent as exact decimal
strings. After a matching `created: true` receipt the worker repeats the exact reservation
request to prove the reservation is durable. Only the matching, still-reserved call and
current authority permit provider I/O. An existing receipt or a lost initial response
gives no authorization to send. The RPC enforces remaining run and monthly balances
under locks.

The provider attempt receives an abort signal. Reservation and provider I/O share a
10-second deadline by default. The private factory accepts a shorter timeout in whole
milliseconds. The guard stops waiting at the deadline even if the provider callback fails
to respond. It suppresses late output and attempts settlement under a separate bounded
deadline, including after caller cancellation. The provider must honor its abort signal.

Final authoritative usage is settled even when a partial response or failed validation
denies output. Missing usage, disconnects and timeouts use `uncertain` and keep the full
reserve. Invalid usage, including reports that throw during validation, uses `invalid`
and halts further reservations for the run and its original company UTC month. A valid
overrun sends the exact actual charge to let T10 apply the same halt. The guard also
halts locally as soon as it detects invalid usage or an overrun. The authenticated worker
shares this halt across model tasks and schema bindings for the same company and run for
the life of the process, including when settlement fails. Values outside PostgreSQL's
integer range use `invalid`.
A matching settlement and a final exact reservation replay must confirm the settled
state and current authority before releasing output. The guard denies unreadable
output and checks bearer expiry, cancellation and the deadline before releasing it. A lost
settlement reply gets one retry with the same arguments, within a new bounded accounting
window. If the settlement never commits, the outstanding maximum remains charged.

The guard returns opaque denials and does not log payloads. Prompts, provider credentials,
provider replies and bearer tokens stay outside the accounting RPCs. Tests use synthetic
provider callbacks and accounting receipts. The worker uses the existing MIT-licensed Zod
dependency and OpenCharter code is AGPL-3.0-or-later. There are no new dependencies.

[T10 RPC protocol](agent-budget.md) · [T09 exact usage](agent-usage.md)
