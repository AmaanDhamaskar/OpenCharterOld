# Recover an Equity posting receipt

Call the server-only `recoverEquityPosting` reader with the exact attempt
retained by the approving server. Supply the company and actor IDs, membership
ID and UTC version, request and decision IDs, reviewed intent, prior revision,
and batch and review digests. Keep versions and revisions as strings to preserve
their full precision.

The reader verifies the original Supabase bearer and the current default
workspace and exact administrator grant before dispatch. It verifies the
T23 receipt using the T56 schema and exact identity checks, then rechecks the
same bearer and the current workspace and grant before disclosing the receipt.
A confirmed result has status `historical` and includes the receipt. Missing
postings, invalid replies, cancellation and authority changes all return
`{ status: "unconfirmed" }`. The reader makes a single status request per call.
An unconfirmed result cannot be used as a posting acknowledgement.

Migration `20261201003700` adds the authenticated
`read_equity_posting_status` RPC. It uses the original approver's active,
email-confirmed, non-anonymous Auth session and matches the exact current
administrator grant, journal, approved decision and proposal in one database
snapshot. The response is the existing T23 receipt or JSON null when no
posting matches. The same receipt remains available after later revisions with
the original authority. Eligibility failures return a permission error.

This lookup is separate from T67 decision recovery. A recorded approval may
still be unconsumed. The status RPC reads immutable posting records and
performs no posting, approval consumption, event or audit writes.

Apply the migration in the existing Supabase deployment flow with
read-committed isolation. The server reader uses the existing Supabase URL and
public API key with the verified caller bearer. Configuration, dependencies
and licensing are unchanged.
