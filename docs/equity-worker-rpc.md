# Worker Equity storage calls

`createSupabaseEquityRpc` in `apps/worker/src/equity-rpc.ts` provides the internal storage boundary
for [M2-T27](tasks/M2/M2-T27-posting-service.md). [M2-T28](tasks/M2/M2-T28-equity-storage-adapter.md)
owns runtime registration. Pass the T26 command, its verified worker grant and the request abort
signal. Keep full ledger snapshots and posted evidence on their caller-authorized read paths.

| Adapter method | Storage operation |
| --- | --- |
| `prepareProposal` | Local submission digest, exact source decoding, official OCF schema checks and T59 JSONB bounds. Returns immutable objects, evidence and import context. |
| `writes.recordProposal` | `record_equity_proposal` with the exact prepared contents, grant, intent, submission ID and prior revision. Accepts the scalar receipt after checking the T26 context and independently recomputing the T59 batch and review digests from the submitted contents and returned request ID and timestamp. |
| `reads.readExecutionInput` | `read_approved_equity_proposal` for the original approving administrator. T60 checks the full input and the nested approval independently against the execution command and verifies both T59 digests. |
| `writes.commitPosting` | `commit_equity_posting` with the exact ordered objects acquired through `readExecutionInput`, the original caller bearer and grant, decision, intent, revision and both digests. |
| `reads.recoverPosting` | `commit_equity_posting` with the exact authorized execution identity and `p_validated_objects` omitted. PostgreSQL returns a previously committed receipt for that identity or denies the lookup. |

Before `recordProposal`, T27 checks the returned prepared objects, references, resulting state and
evidence against the complete verified company history and authorized vault versions. Before
`commitPosting`, T27 repeats those checks at the approved revision on the exact returned execution
input. Pass the original immutable input object to the same adapter instance. Commit and recovery
check the posting receipt against the exact company, approver, grant version, request, decision,
intent, digests and prior revision. The resulting revision must equal the prior revision plus one.
The atomic database write rechecks current authority, revision, evidence and approval consumption.
[Proposal storage](equity-proposals.md) · [Execution input](equity-review-data.md#load-approved-worker-input) · [Posting and receipt recovery](equity-posting.md)

## Credentials and transport

The adapter uses the worker's configured `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
and `SUPABASE_SERVICE_ROLE_KEY`. The URL must be a bare HTTPS origin or literal `127.0.0.1` HTTP
for local development. The public key accepts legacy anon JWTs or Supabase publishable keys. The
privileged RPC transport uses a legacy HS256 service-role JWT. Missing, malformed or crossed
credentials disable the adapter. The adapter checks the caller JWT's role, expiry and optional
`is_anonymous` claim. If the claim is present, it must be boolean `false`.
Supabase Auth independently verifies the exact bearer against the actor, then the RLS membership
query verifies the exact live grant, including role and scopes. Both checks run before RPC dispatch
and again before returning a successful read. Only these caller checks receive the user bearer and
public key. Only the fixed RPC paths receive the service credential.

Each RPC sends one POST on a dedicated connection with no redirects, caching or automatic retries.
The request and decoded response have operation-specific byte limits. The largest envelope limit
is 10,616,832 bytes. T59 independently applies its smaller limits for each JSONB section. The
transport accepts complete identity-encoded JSON and applies cancellation and a 10-second deadline
across the authorization checks and RPC. Receipt JSON is limited to 2 KiB. Revisions stay exact
decimal strings and membership and receipt timestamps retain microseconds.

The adapter returns fixed error codes. `invalid`, `denied`, `inaccessible`, `conflict` and `capacity`
cover local validation and recognized PostgreSQL refusals. `unavailable` covers unavailable reads
and failures before dispatch. `ambiguous` means a dispatched write has no confirmed acknowledgement.
Resolve an ambiguous commit with `recoverPosting` under the exact original identity. An unavailable
receipt leaves the outcome unconfirmed. Load authorized state before attempting execution again.
Keep upstream diagnostics, payloads, credentials and digests out of logs.

This adapter adds no configuration or dependencies. It uses Node.js 24, Zod 4.6.7 (MIT), and the
existing workspace contracts (AGPL-3.0-or-later). The OCF validator uses the existing Ajv 8.20.0
named export (MIT) for TypeScript NodeNext and native Node compatibility. The official OCF schemas
retain their separate licence. [OCF distribution and validation](decisions/0013-equity-boundaries.md#distribution-and-validation)
