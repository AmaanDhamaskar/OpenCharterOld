# 0024 Simulator question session continuity

| Field | Value |
| --- | --- |
| Status | proposed |
| Date | 2026-12-25 |
| Decided by | Orchestrator after [M3-T47 review](../reviews/tasks/M3-T47.md) |

## Context

A financing question can cross several requests. The server opens an authorized
Equity snapshot, optionally obtains a draft through the worker, and asks the user
to confirm the editable terms. The proposal must remain tied to the original
verified session through confirmation, including when the same user signs in again
or refreshes the bearer.

## Decision

Use Node's `crypto.createHash` with SHA-256 to fingerprint the exact verified
bearer, including its scheme. Compute the fingerprint on the web server and keep
it with the original company, user, Equity grant and ledger revision in the
simulator binding. Compare it when opening the simulator, when linking a worker
run to the opening, and when rechecking the opening after the worker responds.

The inline confirmation Server Action captures the binding with its fingerprint
in the encrypted closure payload managed by Next.js. The form carries the edited
terms and explicit confirmation. The action validates those inputs, checks the
fingerprint against the freshly verified bearer, and rechecks the exact grant and
ledger revision before returning a calculated result. The fingerprint serves as a
continuity check within that authorization flow. Keep the fingerprint out of
plain form fields, provider input, logs and durable storage. Keep the bearer out
of the action closure.
[Simulator binding](../../apps/web/lib/equity/simulator-session.ts) ·
[Confirmation action](../../apps/web/app/%28workspace%29/equity/simulator/question/actions.tsx) ·
[Next.js Server Action closures](https://nextjs.org/docs/app/guides/data-security#closures-and-encryption)

## Consequences

A refreshed or replaced bearer invalidates the proposal, even for the same user
and grant. The user must return to the question, request a fresh proposal and
confirm again. This applies to both offline and worker-assisted proposals. The
decision uses the existing Next.js closure protection and adds no key management,
persistence or dependencies.

## Alternatives considered

Capturing the bearer would carry a reusable credential in the action payload.
Binding only the user and Equity grant would allow a proposal to cross bearer
changes. A server-side store would require a separate proposal lifetime and
shared state across web instances.
