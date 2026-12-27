# 0072 Qualify signing on Compose and hosted deployments

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T109 review](../reviews/tasks/M4-T109.md) |
| Milestone | M4 |
| Task | [M4-T109](../tasks/M4/M4-T109-signing-deployment-compatibility.md) |

## Context

Signing handles a single 24 MiB standard rendition plus 33 bytes of framing and up to
32 MiB of payload per stage. Vercel Functions default to 4.5 MB for requests and buffered
responses. Qualifying Fluid Compute configurations can opt into a 20 MiB request beta
on Node.js, Python and Bun. Streamed responses are exempt from the buffered limit. The
20 MiB beta still falls short of the 25 MiB signing request budget. A streamed download
still requires a same-origin session, a private transfer path and a committed release
audit before any browser bytes. The private database lane requires a qualified direct
PostgreSQL session with exact grants, effective logging controls and confirmed commit.
The certificate transition also requires independent control and durable state beyond
the primary restore boundary.
[Vercel Functions limits](https://vercel.com/docs/functions/limitations) ·
[Vercel runtime and payload guidance](https://github.com/vercel/vercel-plugin/blob/7f509c81e0de4819345313a8e216f57ad2e447a1/skills/vercel-functions/SKILL.md#L573-L578) ·
[Private signing transport](../signing-service.md#artifact-transfer-and-verification) ·
[Certificate transition](../signing-activation.md#installation-and-concurrency)

## Decision

For Compose, put the broker behind the shared public ingress with a dedicated private
network and a controllable PostgreSQL and Auth profile. For Vercel with hosted Supabase,
put an operator-controlled ingress before Vercel. Route the signing namespace directly to a
private Node broker, and route the remaining application paths to Vercel. Keep both browser
paths on the canonical origin and keep the broker's member and guest service calls on
authenticated private connections. Admit and release one bounded frame at a time and
commit each exact release audit before handing off response bytes.

Keep T88's member, guest, effect and issuer callers and its exact SQL authority and
transaction boundaries. T64's separate control service has an additional execute-only
login for certificate state changes. Keep the offline owner approval key, independent
transition journal and permanent cross-company key bindings out of the application
database and its restore domain. Under the exclusive transition fence, bound the wait
for durable `commit-armed` acknowledgment while the primary holds the company and
certificate state locks. Roll back without dispatching commit if the acknowledgment
deadline expires. Keep issuance closed through reconciliation. T87 diagnostics and
the T88 Auth profile remain activation gates.
[Topology and provisioning](../signing-deployment.md#routing-and-process-boundaries) ·
[T87 SQL privacy](0058-signing-sql-privacy.md) ·
[T88 authority](0059-signing-service-authority.md)

## Consequences

The hosted profile needs an ingress and private broker in addition to the general worker,
direct primary network access and sufficient hosted installer authority. A managed project
with unverifiable Auth settings, conflicting effective grants or unqualified diagnostic
sinks keeps affected signing lanes closed. The isolated PostgreSQL role proof and
Supabase inventory establish the starting point. The real identities, origin, transport
caps, custody, rollback and end-to-end paths require their own operator qualification.
[Activation and walkthroughs](../signing-deployment.md#activation-rollback-and-walkthroughs) ·
[Role qualification](../signing-role-qualification.md)
