# Equity decision client

Use `recordEquityDecision({ identity, summary, decision }, signal?)` from trusted
Node.js server code after the administrator confirms the displayed proposal and
effect. Pass the reviewer identity and exact verified summary used for that
display. `decision` must be `approve` or `reject`. T29 owns presentation,
confirmation and the server action that establishes which proposal the user
reviewed. Derive the summary from verified server-side review data and bind the
confirmation to it. [Equity review reads](equity-review-client.md)

The client verifies the live non-anonymous session and selected workspace, then
checks the exact administrator grant and revalidates the pending proposal,
including both digests. It rechecks the session and grant before making one
bounded authenticated POST to `record_equity_decision` with the same verified
caller bearer. The RPC checks authority and revision under lock and records the
decision and audit together. The write acknowledgement must match the exact
actor, tenant, grant version, request ID, review digest, operation, revision and
choice. A successful PostgREST response may carry `Content-Range: 0-0/*`.
The client then reads `read_equity_decision_status` in a separate request using
the original bearer and exact proposal and grant. It verifies the committed
receipt against the original choice and the acknowledgement's decision ID, then
rechecks the same session and grant. This sequence shares one 10-second
monotonic deadline and the review client's fixed errors.
[Decision RPC](equity-approvals.md#record-a-decision) ·
[Decision status RPC](equity-review-data.md#recover-a-decision-receipt)

- `status: "unconfirmed"` carries the exact `attempt` when the write may have
  reached the database. Use `recoverEquityDecision(attempt, signal?)` for an
  explicit status read. If the write acknowledgement passed validation, the
  attempt includes its decision ID. Recovery validates the original choice and
  identity, including the decision ID when present. A result with
  `status: "historical"` carries a verified recorded decision. Recovery
  performs zero writes and grants no execution authority. Keep an unresolved
  decision unconfirmed. The client never resubmits the write.
- `status: "recorded"` carries the independently verified committed receipt
  and separate `posting` status. Rejection returns `posting.status: "not_requested"`.
  A verified fresh approval gives T57 the matching company, actor, grant,
  revision, operation, request, decision and both digests. T57 applies its own
  30-second deadline and freshly verifies execution authority before dispatch.
  The worker rechecks authority, proposal, approval and ledger state.
- `posting.status: "posted"` carries a verified posting receipt.
  `"not_dispatched"` carries a fixed T57 error code and leaves the approval
  recorded. `"unconfirmed"` means the posting result requires an authorized
  check using the original request and decision. Check that result before any
  further action. [Posting handoff](equity-client.md)

Before a decision is dispatched, an `EquityReviewError` reports invalid
input, missing authority, changed state, cancellation, timeout or service
unavailability. A bounded and validated database denial or changed-state
response can also establish a refusal after dispatch. Transport failures and
malformed, incomplete or mismatched acknowledgements leave the write
unconfirmed. Missing, mismatched or unavailable commit confirmation also
leaves the write unconfirmed. Cancellation after dispatch can leave the
corresponding decision or posting unconfirmed. Request bodies, credentials and
raw diagnostics stay server-side and out of URLs and logs.

The client uses existing Supabase origin, public API key, session cookies and
private worker origin configuration. Dependencies and versions are unchanged.
It reuses Node.js 24 transport, Zod 4.6.7 (MIT) and workspace packages
`@opencharter/core` and `@opencharter/equity` at 0.0.0
(AGPL-3.0-or-later).
