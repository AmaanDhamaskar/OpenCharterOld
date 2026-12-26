# 0023 Assistant closure confirmations

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-25 |
| Decided by | Orchestrator after [M3-T128 review](../reviews/tasks/M3-T128.md) |
| Task | [M3-T128](../tasks/M3/M3-T128-closure-selection.md) |

## Context

The Compliance server action checks the user's selected obligation and
evidence. The browser then sends a separate POST to the broker. The POST
needs to carry the confirmation made under the exact session and grant
that authorized the selection.

## Decision

After validating both canonical evidence IDs and checking the obligation,
evidence and live grant, the server action issues a random UUIDv4 using
Node's `crypto.randomUUID()`. Its 122 random bits give the browser an
opaque reference without introducing a signing key. The browser passes it in
the JSON body as `closureConfirmation`. The server stores a SHA-256 digest
of the reference as the lookup key. The entry binds the exact closure
command, including the obligation revision and both evidence IDs, to the
verified run authority and a SHA-256 digest of the original bearer. The
server action captures the grant and bearer digest in the framework's
existing encrypted closure. The confirmation store retains only the
digest of the bearer.

The broker hashes the submitted reference and its own freshly verified
bearer. Before registering a run, it matches the stored command, bearer
digest, actor, company, task, workspace and membership version. A
successful match consumes the entry synchronously. A mismatch is denied.
Consumption still stands if a later broker or worker check fails. The
worker may record a pending proposal for a separate approval.

The same Node process shares the in-memory map between the action and
broker bundles. A monotonic deadline limits entries to 60 seconds, and a
timer deletes expired entries. The map holds up to 64 entries and can
evict the oldest entry. Restart and routing to another process make an
outstanding confirmation unavailable. Deployments must route the action
and subsequent broker POST to the same Node process. This uses the existing Node cryptography and Zod validation. Deployment
uses the existing broker and worker configuration.

The interruption warning uses a same-tab session storage key built from
a SHA-256 digest of the serialized company, user and obligation IDs.
This digest namespaces the warning without putting those raw IDs in the
key. It carries no authority. The stored warning contains neither the
confirmation reference nor the private request.

## Consequences

The confirmation is short-lived and single-use. Its use requires the
original verified authority. Keep the reference and request body out of
logs, and keep the reference out of URLs and browser storage. For an
interrupted submission, verify the outcome before submitting again.

[Web broker guide](../agent-web.md) · [Source reference decision](0022-assistant-source-reference.md)
