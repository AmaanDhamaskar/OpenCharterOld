# 0059 Choose the private signing transaction and session boundary

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T88 review](../reviews/tasks/M4-T88.md) |
| Milestone | M4 |
| Task | [M4-T88](../tasks/M4/M4-T88-signing-service-authority.md) |

## Context

The signing tables are private. A valid Auth session, verified guest
credential, provider response or certificate does not by itself authorize
a signing effect. A later signing service must preserve immutable review
bindings, current authority and diagnostic privacy through commit.
[Review commitment](0054-signing-review-commitment.md) · [SQL privacy](0058-signing-sql-privacy.md)

## Decision

Use a server-only signing broker and dedicated signing worker processes
on the deployer's private network. Separate member, guest, effect and
issuer commands by authenticated endpoint and execute-only database
login. Use the Node 24 pure JavaScript `pg` client, with
[`pg` 8.23.1](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg/package.json)
as the qualification target. Connect directly to the Supabase PostgreSQL
17 primary over verified TLS. Use fixed functions, binary bound inputs,
qualified physical sessions and explicit Read Committed transactions.
Stage bounded artifacts, recheck trusted projections under the prescribed
locks and release results only after a confirmed commit and current
authorization. Give guest selector preflight only the tenant-qualified
inputs needed to bind the credential. The credential worker applies
ADR 0034's constant-time comparison between fixed prepare and finish
commands in one bounded transaction with the exact credential and T42
budget locks held. A restricted context permits the exact metering
transitions before guest authorization. Commit an eligible failure charge,
challenge increment and exact worker-operation receipt together. Use a
separate scoped reader to recover only the fixed outcome on a fresh
connection, including after the fifth failure or a committed session
creation with a lost reply. Roll back an interrupted verification before
confirming any effect. Gate the member lane on a verified compatible Auth
profile and enforce the exact session and token deadlines under lock.
[Service contract and qualification](../signing-service.md)

## Consequences

Enable each lane only after its database grants, driver, diagnostic sinks,
session checks, workflow and recovery controls pass on isolated Supabase
and the deployment topology qualifies. Gate sealed mode separately.
This decision changes no running behavior, settings or grants and adds
no dependencies. The candidate driver is MIT; this documentation follows
the repository's AGPL-3.0-or-later licence.

## Alternatives considered

The Vault and Equity PostgREST transports remain suitable for their
existing interfaces. Signing needs a distinct physical-session profile,
binary input and explicit commit acknowledgment. Transaction poolers
can change the backend between transactions. Shared worker or PostgREST
roles also broaden the signing trust boundary. [Existing boundaries](../signing-service.md#existing-boundaries)
