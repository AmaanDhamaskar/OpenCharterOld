# Committed guest start response

[T167](tasks/M4/M4-T167-signing-guest-start-response.md) connects the
[T120 browser boundary](signing-browser-requests.md), [T155 proof
issuance](signing-guest-proofs.md) and [T156 pending
storage](signing-guest-start.md). The helpers are private Node modules.
The broker route and transaction adapter still require qualification before
activation.

## Worker custody and commit

Give the broker helper the admitted T166 start record from the initiating
document's explicit, same-origin POST. The broker pins its fresh private
operation UUID and dispatches once with the exact origin and admitted signer
or viewer family. The worker independently pins the configured company,
canonical HTTPS origin and active proof-key generation. It issues the
binding by calling T155 with the admitted family and freshly sampled worker
UTC epoch milliseconds. A start admits one unassigned binding. Invitation,
code, document and signing authority require the later worker gates.

Each accepted worker operation exposes single-use completion and abort.
Completion owns the transient T155 result while the configured credential
adapter runs. The adapter receives the frozen T156 durable projection and
its pinned coordinates, along with the private operation UUID and a
cancellation signal. The [T179 bind](#private-postgresql-frame) carries the
independently pinned company, origin, family, flow and key generation
together with the durable projection. The operation UUID stays in private
memory.

The adapter must own one dedicated [qualified T88 session](signing-service.md)
on the writable primary at Read Committed. Match the exact T179 statement,
the fixed SQL response and successful statement completion on that session
before committing. Confirm the commit and idle readiness using the qualified
driver protocol evidence from the [T113 completion contract](signing-transaction.md#completion-and-recovery).
Only then report the closed confirmation with the same operation and flow
UUIDs, creation `create_signing_guest_start` and outcome `committed`.
Statement completion, a commit request, rollback and transport uncertainty
provide no release evidence. The helper trusts the adapter to attest this
sequence truthfully. It does no SQL or driver qualification itself.

Keep acquisition, lock, statement and transaction waits bounded. Honor
cancellation, roll back when safe, and close the physical session on every
exit. Follow the [T87 diagnostics profile](signing-sql-privacy.md) and keep
the exact input and result out of logs, traces, error causes and durable
worker records. Release requires the matching committed confirmation and
fresh trusted worker time within the original exclusive deadline. On abort,
failure or completion, the worker drops its issued-result reference.
Adapter-owned values and copies require their own teardown. JavaScript strings
are released by dropping references. After abort or uncertainty, discard
late outcomes and leave any committed row to expire and retire under T156.
A later explicit start needs fresh admission and a new operation.

## Private PostgreSQL frame

[T179](tasks/M4/M4-T179-signing-start-frame.md) defines an internal worker
codec and private SQL invoker helper. The codec uses the existing Zod
contracts to validate and take ownership of the exact closed T167 creation
input, including its operation UUID. It verifies the durable binding and
redeem context against the independently supplied coordinates before encoding.
The frame holds only the six logical arguments to T156. The cookie, tab,
command bearers and operation UUID stay outside the bind.

Send the owned Node `Buffer` as the one binary `bytea` argument to the
unnamed extended query below. Use a text result and an array row projection.
The SQL helper returns one row and one text column named `outcome` with the
fixed value `created` after a successful T156 call. Locks and writes remain
tentative until the transaction commits.

```sql
SELECT opencharter_private.create_signing_guest_start_frame($1::bytea) AS outcome
```

The version-one frame is exactly 24 positional UTF-8 fields separated by
23 single LF bytes. Its permitted values are ASCII. Every slot occurs once,
with no field names, escapes, BOM, padding or final delimiter.

| Slots | Fields in order |
| --- | --- |
| 1 | Literal `oc-guest-start-v1` |
| 2–6 | Pinned company UUID, HTTPS origin, family, flow UUID and key generation |
| 7–16 | Binding company UUID, HTTPS origin, family, flow UUID, key generation, binding generation, start and expiry milliseconds, cookie verifier and tab verifier |
| 17–24 | Context stage, flow UUID, command generation, issue and expiry milliseconds, then redeem, continue and logout verifiers |

The company UUID is lowercase hyphenated hexadecimal and the flow UUIDs
are lowercase UUIDv4 with the RFC variant. Family is `signer` or `viewer`.
The credential worker validates the configured origin with T155's WHATWG
URL check and sends its exact ASCII serialization of at most 512 bytes.
Key generation is an integer from 1 through 4,294,967,295. Both proof
generations are `1` and the stage is `redeem`. Times are nonnegative safe
integers with a 900,000-millisecond lifetime. All numbers use unsigned
decimal with no leading zeros. The context repeats the exact binding flow
and times. The five distinct verifiers use canonical unpadded base64url
for 32 bytes.

The maximum is 1,563 bytes. It includes the 17-byte version, two sets of
coordinates of at most `36 + 512 + 6 + 36 + 10` bytes apiece, two one-byte
proof generations, four 16-digit times, the six-byte stage, the 36-byte
context flow UUID, five 43-byte verifiers and 23 delimiters. This is the
T179 command bound. T113's existing synthetic fixture keeps its own bounds.

The invoker checks the byte limit before strict UTF-8 decoding inside the
T87 exception-protected block. It requires the exact slots and encodings,
checks the HTTPS authority form, addresses and port, compares the pinned
coordinates with the durable copy and calls T156 once. T156 still controls
company-first locking, fresh database time, duplicate and capacity denials,
and the exact row written. Both layers keep fixed diagnostics for invalid
frames, contention, isolation, duplicate identity and capacity. The helper
has no application execute grant. Dollar-quoted origin patterns preserve
backslashes with `standard_conforming_strings` set to either `on` or `off`.

Before enabling any caller, T88 still requires an execute-only guest login
and a narrowly scoped, non-bypass executor under forced RLS. The fixed
entry point must establish protected company and operation scope bound to
the physical backend and transaction. It must verify origin, family,
worker-issued flow and key generation against trusted configuration and
the admitted call, independently of the frame's two matching copies.
Qualify the installed driver, direct TLS transport, startup and transaction
profiles, T87 diagnostic sinks, and the complete reply and COMMIT evidence.
The later adapter owns each buffer and any driver copies and must handle
cancellation, bounded waits and session teardown. Use no automatic replay
or response release after an uncertain commit.

## Private hop and HTTP output

Use one authenticated, confidential [T109 mTLS exchange](signing-deployment.md#routing-and-process-boundaries) between
the broker and credential worker. Bind the return channel to the exact
in-flight call and initiating HTTP request. Disable retries, duplicate
dispatch, response replay and redirects at every hop. Invoke the broker helper
once per admitted request. On disconnect or timeout, cancel the worker operation
and discard both sides' response data. Apply a small byte cap before decoding
the private response. A 768-byte cap accommodates the fixed JSON projection.
Use strict UTF-8 and reject duplicate fields before object validation. The
broker accepts only a closed Zod-validated operation UUID, exclusive deadline,
pending cookie value and tab projection. The UUID must match its own
in-flight operation. Neither proof validity nor commit authority comes from
the response schema or the selector.

After validating the reply, sample the broker's trusted UTC epoch milliseconds.
Keep both clocks synchronized and budget for transit and teardown. Issue
exactly one `__Secure-oc-guest-pre-<flow-uuid>` cookie with the original
`gb1` value, `Secure`, `HttpOnly`, `SameSite=Strict` and
`Path=/signing/guest/`. Omit `Domain`. Floor remaining milliseconds to
whole seconds for `Max-Age` and require at least one whole second. The
server's exclusive deadline always governs use.

Return the initiating document's flow UUID, tab proof and redeem, continue and
logout command proofs in JSON. Keep them in document memory. The cookie bearer
appears only in the cookie header. The deadline, private operation UUID,
tenant coordinates, verifiers, storage result and diagnostics stay out of
the HTTP response. All outcomes use private no-store caching, no referrer and
an enforcing deny-all CSP for script-free JSON. Use the same generic cookie-free
failure for invalid, expired, cancelled and unconfirmed outcomes. Keep headers
and bodies out of proxy logs and response capture. In the browser, only the
bounded HttpOnly cookie may persist. The later isolated HTTPS qualification must check cookie handling, tab isolation,
late and lost responses and absence of credential persistence in the serving
path on both hosting options.

Configuration reuses the T154 broker and T155 worker settings. The helpers use
the existing Zod dependency and Node APIs. The repository's AGPL-3.0-or-later
licence applies.
