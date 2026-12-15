# Active Equity sessions

Apply migration 03400 to require a current Supabase Auth user for direct OCF reads and
authenticated Equity RPCs. A signed token and an unchanged company grant remain insufficient
after an account ban, soft deletion, or conversion to an anonymous account. A session for a
missing Auth user is denied. A future ban expiry blocks access, and a past expiry permits an
otherwise eligible session. Clearing a soft deletion restores eligibility under the same checks.

A present `is_anonymous` claim must be the JSON boolean `false`. Supported legacy sessions
can omit that claim. Direct OCF reads and authenticated Equity RPCs keep their existing
company and role checks and their existing email verification requirements. The database
reads the corresponding Auth row for the signed-in user's eligibility and grants no access
to the Auth table.

Holder self-mapping, worker replay, and holder instrument reads still require a verified
email and the exact current membership and assignment. A mapping grants no broad Equity
or vault access. Worker replay and instrument calls check the original holder's claims
and live Auth account separately from the worker's database role. Replay confirmation
rechecks the grant and Auth account after taking the company lock.

Verified active admins can still look up and revoke a disabled recipient's assignment.
The mapping response retains its identity and sets `recipient_verified` to `false` while
the recipient is ineligible. Holder mapping and instrument audits remain visible only to
verified active admins in the audit row's company.

Reads use current database state at the statement snapshot. M2-T116 covers account
rechecks under the locks for Equity mutations. No deployment settings or dependencies
are added. This migration uses the existing Supabase Auth schema and PostgreSQL.
