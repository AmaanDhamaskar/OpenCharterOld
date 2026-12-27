# 0053 Signing review assignment commitment

| Field  | Value                                                        |
| ------ | ------------------------------------------------------------ |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T78 review](../reviews/tasks/M4-T78.md) |
| Task   | [M4-T78](../tasks/M4/M4-T78-review-assignment-commitment.md) |

## Context

A reviewed signing plan describes assignments and placement. Immutable
recipient, document, grant and field rows project it into the private
signing service. The complete review commitment needs one reproducible
binding for the plan and the exact protected recipient delivery facts.

## Decision

Rerun T02, T14 and T16 and match the independently resolved T09, T21
and T22 projections in the exact review context. Enforce T29 document
and page bounds. Use platform SHA-256 over the domain-separated version
1 [canonical encoding](../signing-review-commitment.md#version-1-wire-representation).
Preserve serial routing and document and field slots. Canonically order
parallel assignments and grant sets. Bind the randomized T15 wrapper and
opaque contact version with their assignment and principal.

## Consequences

This internal Node helper supplies one component for T79. Keep
authenticated contact, full source eligibility and measured PDF checks
in the private service. Changes to bound facts require a fresh review.
There are no new dependencies, formats for encrypted payloads, or
configuration settings.
