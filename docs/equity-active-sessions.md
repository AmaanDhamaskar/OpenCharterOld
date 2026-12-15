# Active Equity sessions

Migration 03400 requires a current Supabase Auth user for direct OCF reads and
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

Reads use current database state at the statement snapshot.

Migration 03600 rechecks the live Auth account under the company's write lock for
proposal submission, approval or rejection, atomic posting, and holder mapping
decisions. Approval and new posting require both the original proposer and the
deciding admin to be active and to retain their exact grants. The Auth row share
locks prevent a concurrent account change from taking effect before the write
commits. The database evaluates ban expiry when it checks the locked account.

Holder assignment requires a verified active admin and a verified active
recipient with their exact grants. A verified active admin can revoke an exact
assignment even if its recipient is banned, soft-deleted or anonymous.

A denied write leaves the proposal, decision and posting journals, OCF rows,
events and audits intact. An active approver with the exact grant can recover a
committed posting receipt even if the proposer is now inactive. Recovery returns
the original receipt and records no additional posting, event or audit.

These migrations reuse the existing Supabase Auth schema and PostgreSQL. They add
no deployment settings or dependencies. The migration code is licensed under
AGPL-3.0-or-later.
