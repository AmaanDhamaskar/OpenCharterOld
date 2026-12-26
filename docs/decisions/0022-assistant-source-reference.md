# 0022 Assistant source references

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-25 |
| Decided by | Orchestrator after [M3-T119 review](../reviews/tasks/M3-T119.md) |

## Context

An assistant source lookup needs the original verified T39 request and its
released result. The browser needs a reference it can pass back to the web
server without access to the private request or its bearer.

## Decision

Node's `crypto.randomBytes` generates a fresh 256-bit reference. The web
process stores its SHA-256 digest as the lookup key and stores a SHA-256 digest
of the original bearer. It compares a freshly verified bearer's digest with
`timingSafeEqual` and confirms the original actor, company, workspace grant
and run before reading the source. The handoff expires after two minutes and
can hold at most 64 results.

## Consequences

No new secrets or persistence are required. Source requests need both the
original live bearer and access to the web process that released their result.

## Alternatives considered

An authenticated token that carries the private result would move more
authority into the browser and require key management. A shared cache or
database would retain private request data beyond the originating web process.
