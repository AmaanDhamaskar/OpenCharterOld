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
cancellation signal. Bind only the company, origin, family, flow, key
generation and durable projection to
`opencharter_private.create_signing_guest_start`. Keep the operation UUID in
private memory. The SQL routine returns void.

The adapter must own one dedicated [qualified T88 session](signing-service.md)
on the writable primary at Read Committed. On that session, match the exact
T156 statement and its successful completion before committing. Confirm the
commit and idle readiness using the qualified driver protocol evidence, as
in the [T113 completion contract](signing-transaction.md#completion-and-recovery).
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
