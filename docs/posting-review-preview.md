# Pending Equity posting review

From trusted Node.js server code, call `readPostingReviewPage(input, signal?)`
with the authenticated workspace and actor and the current T80
`expected_revision` as a decimal string. Use `"0"` for an empty ledger. The
page defaults to 25 summaries and accepts a limit from 1 through 50. The
pending-page RPC checks the administrator grant and head in the same
statement. The adapter verifies the live caller and checks the default
workspace and exact grant with T122 before releasing the page.
[Review reads](equity-review-client.md)

For continuation, keep the returned `identity` and `nextCursor` in trusted
server state. Supply the same `company_id`, `actor_id`, `expected_revision`,
the original `membership_id` and `membership_updated_at` under `grant`, and
the unmodified cursor under `before`. A null cursor ends the list. Keep
revisions and UTC timestamps as strings so large revisions and microseconds
survive. If the grant or revision changes, reload the ledger and start a
fresh page. The queue can change between requests as proposals are created
and decided.

## Preview and confirmation

Call `readPostingReviewPreview({ identity, summary }, signal?)` with the
identity and exact selected summary from the verified page. The server
validates T67's full pending detail and both proposal digests. T80 loads the
complete ledger and T73 posted evidence at the exact prior revision using
the original authenticated bearer and administrator grant. T69 replays that
ledger and the full proposal with the worker's export-capacity dates. After
replay the server rereads the exact pending detail against the current head
and rechecks the original session and current workspace grant before release.

Render `display` from the returned preview. It carries the exact proposed
objects and import context, proposer, prior and proposed revisions,
comparison dates, affected object and transaction IDs, evidence, findings,
financings and effects. Before and after positions use one comparison date.
Preserve exact quantities and source document/version pairs. Use authorized
vault reads for document content. Show missing instruments, missing
corporate consents and pending posting approval independently, including
findings on the posted ledger. [Evidence and checks](equity-review-data.md)

Keep `confirmation` in trusted server state bound to this displayed preview
and its authenticated administrator. A server action should resolve that
state and take the explicit approval or rejection choice before calling
`recordEquityDecision({ ...confirmation, decision }, signal?)`. Browser
values may select a server-held review or convey the decision choice.
Resolve the identity and summary on the server. Keep proposal data and
confirmation state out of URLs and logs. T78 revalidates authority,
proposal and committed decision, and owns any subsequent posting dispatch.
Use authorized read-only recovery for ambiguous outcomes.
[Equity decision client](equity-decision-client.md)

The helpers accept cancellation and share one 10-second deadline across reads
and replay within each operation. Failures return fixed `EquityReviewError`
codes and messages. A failed replay returns `unavailable`. A changed head or
closed proposal requires a fresh queue and review. Neither helper records a
decision or posts a ledger entry.

The helpers use the existing Supabase origin and public API key, session
cookies and Node.js server runtime. They reuse Zod 4.6.7 (MIT) and the
`@opencharter/core` and `@opencharter/equity` workspaces at 0.0.0
(AGPL-3.0-or-later). Configuration, dependency versions and licensing are
unchanged.
