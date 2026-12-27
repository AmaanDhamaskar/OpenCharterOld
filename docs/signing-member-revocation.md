# Member signing session revocation

Migration 05440 records one explicit signing revocation for an exact company,
Auth user and Auth session. The record contains those UUIDs, the server-issued
operation UUID and the primary database's revocation time. The company key
references the tenant directly. Auth and membership rows are mutable, so the
history carries their scope through the locked write and remains after session
deletion, account deletion or membership replacement.

## Recording sign-out

A future trusted sign-out command can call
`opencharter_private.record_signing_member_session_revocation` inside a Read
Committed transaction. Verify the exact bearer subject and session and resolve
the selected company from trusted workspace state before calling it. Generate
the operation UUID in the service and reuse it for recovery. The same operation
and exact scope return the first timestamp, including after Auth deletion.
An operation UUID belongs to one scope globally. A different operation cannot
replace an existing revocation.

A new record requires a current membership in that company and a live
non-anonymous Auth account that owns the exact session row. Any current
membership can record sign-out after an approval role or scope is lost.
A retained session can be revoked after its session deadline, and an account
ban can coexist with revocation. Complete membership removal already makes
that workspace ineligible for member signing. Exact replays use the immutable
record and work after removal.

The record affects one session within the selected company. A parallel
session or a membership in another company has its own eligibility check.
The future sign-out broker must resolve every signing workspace that the
session can reach if the supported sign-out spans workspaces. Use a separate
scoped operation per workspace. Confirm the durable revocation before
attempting Auth logout through the existing sign-out flow. The browser can
still clear local cookies when remote confirmation is unavailable, as in the
[existing sign-out contract](agent-sign-out.md).

## Checking member eligibility

The private `require_signing_member_session` helper resolves the matched Auth
user and current tenant membership ID and version. It returns the earlier of
the verified token expiry and the finite session deadline. A null session
deadline leaves the token expiry as the bound. The helper checks the account
for anonymity, deletion and a current ban. It checks the token's not-before
time when supplied. Absence, an expired deadline, nonfinite deadlines or local
signing revocation cause a fixed denial. Signing, approval and release each
require their own exact grant and resource authority in addition to session
eligibility.

Follow [ADR 0059](decisions/0059-signing-service-authority.md) and the
[member session profile](signing-service.md#member-session-profile). The
future caller must verify the bearer over the configured Auth transport,
match the issuer, audience, role, subject and exact session to the verified
cookie session, and hold the shared lock on the active, compatible Auth
profile generation before acquiring the operation locks. The compatible
profile has the Auth v2.200.0 global timebox, inactivity and low-assurance
limits and single-session enforcement disabled. Authentication verification
and activation are caller prerequisites. Check the returned deadline again
at final authorization and before any member release.

The lock order is activation generation, company, exact memberships, Auth
user and Auth session. The helpers lock the company `FOR NO KEY UPDATE` and
the membership and user `FOR SHARE`. Eligibility takes the exact Auth
session `FOR SHARE`. Revocation takes the same row `FOR NO KEY UPDATE`.
For a workflow with several grants or accounts, acquire all grant locks in
membership ID order before the Auth locks, and use Auth user ID and then
session ID order. Keep these locks through commit. After waiting for the
locks, eligibility uses a fresh statement to check the locked identities
and revocation and reads `clock_timestamp()` for its time boundary. The
insert guard stamps history after obtaining the locks.

## Verification and activation

The storage uses forced row-level security with deny policies for all four
operations, explicit ACL revokes and unconditional history guards. The
internal helpers run as the caller. The eligibility helper sets
`row_security = off` for the deny-only migration so PostgreSQL raises
whenever RLS would apply, even if a policy would allow the matching row.
The setting keeps filtered rows from looking like absent revocations and
confers no privilege to bypass policies. This migration adds no runtime
grants, deployment settings or dependencies. Web sign-out and other
application paths remain on their existing contracts. The SQL, tests and
documentation use the repository's AGPL-3.0-or-later licence.

The synthetic SQL fixture checks exact and crossed scope, Auth account and
session eligibility, fresh deadlines, rollback, history retention, fixed
diagnostics and effective permissions. Its direct Auth row changes stay
inside its own rollback block. Browser and worker roles have no table or
helper access. Temporary non-bypass grants inside the fixture exercise
the four RLS policies independently.

Before activation, add a migration that replaces this eligibility helper's
function-level `row_security = off` with a positive protected T88 context
check and a scoped RLS visibility check. Explicitly require the verified
company, user and session scope to have an active transaction context before
interpreting an empty revocation read. Qualify the exact lookup with
`row_security = on`, scoped policies, narrow ACLs and a `NOLOGIN`,
`NOBYPASSRLS` executor. Prove that a stored revocation is visible within its
verified scope and that absent or mismatched context causes a fixed denial. Run the isolated Auth integration cases with
refresh, concurrent account ban and deletion, supported local sign-out,
and both orderings of eligibility and revocation. Check token and session
expiry across a lock wait, and recheck with the generation draining and
each incompatible policy enabled separately. Exercise uncertain commits
and exact replay after session deletion, then check the scope of a
multi-workspace sign-out. Qualify the physical connection, diagnostic
sinks and fixed failures through commit under
[ADR 0058](decisions/0058-signing-sql-privacy.md).
