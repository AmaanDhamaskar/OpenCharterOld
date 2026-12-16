# Worker model metering

The private worker passes original [validated settings](agent-model-settings.md), a trusted
model task and a verified interactive run scope to `createGuardedModelCall`. Prepare the
provider attempt with the same settings and task. A route requires verified per-attempt
billing ceilings for the full request and response. Token counts use whole tokens and
cost uses whole USD micros rounded up. The authenticated database adapter is supplied by
M3-T62.

Generate and persist a worker-owned call UUID for each planned attempt. Reuse that UUID on
recovery and retries. The guard sends the T10 accounting parameters and verified claims
through a scoped database interface. The interface must check live authority, preserve
exact integer values and return the full committed RPC response. A single matching
`created: true` reservation authorizes one provider attempt. An existing receipt or a
lost response gives no authorization to send. The RPC enforces remaining run and monthly
balances under locks.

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
halts locally if an invalid or overrun settlement cannot be confirmed. Values outside
PostgreSQL's integer range use `invalid`.
Only a matching committed settlement releases successful output. The guard denies
unreadable output and checks cancellation and the deadline after reading it. A lost
settlement reply gets one retry with the same arguments, within a new bounded accounting
window. If the settlement never commits, the outstanding maximum remains charged.

The guard returns opaque denials and does not log payloads. Prompts, provider credentials,
provider replies and bearer tokens stay outside the accounting RPCs. Tests use synthetic
provider callbacks and accounting receipts. The worker uses the existing MIT-licensed Zod
dependency and OpenCharter code is AGPL-3.0-or-later. There are no new dependencies.

[T10 RPC protocol](agent-budget.md) · [T09 exact usage](agent-usage.md)
