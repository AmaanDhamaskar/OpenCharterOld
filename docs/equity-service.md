# Worker Equity posting service

`createEquityPostingHandlers({ rpc, readLedger })` in
`apps/worker/src/equity-service.ts` provides the three
[private Equity command](equity-transport.md) handlers. Supply one
`createSupabaseEquityRpc` instance and a
`createSupabaseEquityLedgerReaderWithEvidence(env, decodeProposalJsonBytes)`
reader. The reader uses the caller's bearer under RLS and loads the complete
ledger and its posted evidence under the exact verified grant.
[Worker storage calls](equity-worker-rpc.md) · [Scoped snapshot](equity-reading.md#include-authorized-posted-evidence)

For a native or import submission, the storage adapter binds the submission
digest to the exact source bytes and decodes them against the official OCF
schemas. The handler matches the verified company and expected revision and passes
the complete snapshot and its posted evidence to the shared
[posting preview](equity-preview.md). The draft carries the original ordered
objects, the proposed evidence and any verified import context. PostgreSQL
assigns the request ID and submission timestamp when recording the proposal.
The preview checks cross-batch references, supported history, exact replay,
transaction evidence and cumulative read and export capacity. Missing
instruments and corporate consents are separate review findings. A successful
preview lets the continuation request a human review. The record operation
rechecks the grant, head and exact evidence versions and binds the immutable
contents to its receipt digests.

Execution reloads the full proposal for the original deciding admin and exact
current grant. The verified input binds the recorded approval, request,
company, intent, revision, batch digest and review digest. The handler reads the
complete matching snapshot again and reruns the same preview on the approved
input. It passes the exact verified object issued by the storage adapter to
the atomic posting operation, which rechecks active authority, revision and
evidence and consumes the approval with the write. Native preview export
capacity uses a fixed ISO date and whole-second UTC timestamp to measure
encoded metadata. The shared preview derives its replay cutoff from the
complete ledger, using the original manifest for an import.

If an execution request's approved input is inaccessible or a competing post
changes the snapshot, the handler can ask storage for an already committed
receipt under the same identity. After an inaccessible or ambiguous commit
response, it makes a single receipt lookup with the original command and no
validated objects. PostgreSQL can return the original posting receipt even
after the ledger advances. If neither call confirms the posting, the response
is a fixed failure. The service never retries a write inside the same request.
Proposal retries use the original submission identity.
[Atomic posting and recovery](equity-posting.md#receipt-recovery) · [Proposal retries](equity-proposals.md#identity-and-retries)

The route returns wire receipt metadata only. Validation details, OCF objects,
evidence links, upstream diagnostics and credentials stay out of logs and
response bodies.

## Deployment

Set `WORKER_EQUITY_POSTING_ENABLED=1` on the private worker after applying
the M2 migrations through [T116](tasks/M2/M2-T116-active-equity-decisions.md)
(version `20261201003600`) and verifying the effective
[PostgREST commit mode](equity-worker-rpc.md#postgrest-transaction-mode).
The worker registers the two proposal handlers and the approved-posting
handler only with a valid configured Supabase origin, anon or publishable
key, and legacy HS256 service-role JWT. With the flag unset or with
unusable configuration, those handlers are unavailable. Keep the service
credential and enable flag out of the web process. The private listener
also serves the existing holder and vault operations.

Run `pnpm test:e2e:auth posting.equity.spec.ts` for the disposable production
worker and gateway checks. Separate database connections verify that the
proposal and posting survive their HTTP requests and that repeated execution
commits one posting. Use the same separate verification against an isolated
deployment configured like the target before activation.

The service reuses Node.js 24, Zod 4.6.7 (MIT), Ajv 8.20.0 (MIT), and the
pinned OCF v1.2.1 schemas under their
[upstream licence](decisions/0013-equity-boundaries.md#distribution-and-validation).
Application code remains AGPL-3.0-or-later. There are no new dependencies.
