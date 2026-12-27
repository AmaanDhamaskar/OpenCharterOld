# 0069 Qualify the private PostgreSQL driver

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T101 review](../reviews/tasks/M4-T101.md) |
| Milestone | M4 |
| Task | [M4-T101](../tasks/M4/M4-T101-signing-pg-driver.md) |

## Context

[ADR 0059](0059-signing-service-authority.md) requires a direct private
PostgreSQL session with a binary command parameter and a confirmed commit.
[ADR 0058](0058-signing-sql-privacy.md) applies diagnostic privacy from
connection and bind through commit. The worker needs evidence for the
exact driver before any signing login, grant or service entry point.

## Decision

Qualify pure JavaScript `pg@8.23.1` and its separate
`@types/pg@8.23.1` declarations on Node 24.23.0 and pnpm 12.25.1.
Keep both pinned as worker development dependencies for the real Client
tests. The public stable tarballs matched the frozen lock integrities
and the approved MIT and ISC licence policy. The optional native peer
was excluded from resolution. [Release evidence and licences](../signing-driver.md#release-and-dependency-evidence)

Use one owned Buffer for the single typed `bytea` bind in a fixed
unnamed extended query. Require bounded canonical text results.
Use the expected commit command result and idle ReadyForQuery on the
same physical connection as prerequisites for release. On uncertain
outcomes, require the separate authorized receipt check on a fresh
verified session. [Wire and commit behavior](../signing-driver.md#wire-behavior-and-buffering)

## Consequences

In-memory tests qualify the driver transcript and event ordering using
synthetic protocol messages. A database integration, TLS and topology
qualification, isolated privileges, resource bounds and diagnostic
privacy evidence are prerequisites for activation. Any new driver
pin or native, pooling or result-parsing path requires fresh
qualification. [Database and topology gates](../signing-driver.md#database-and-topology-gates)
