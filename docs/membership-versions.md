# Membership versions

A membership grant is identified by its UUID and exact `updated_at` value. PostgreSQL
stores the timestamp at microsecond precision. Carry the database value through exact-grant
checks without rounding it through a JavaScript `Date`. Authorization still requires the
current user, company, role and workspace scopes under the existing read and approval rules.

An update uses the later of the statement timestamp and the previous version plus one
microsecond. PostgreSQL locks the membership row during the update. At READ COMMITTED, a
waiting update uses the latest committed row and advances from its version. At higher
isolation, PostgreSQL can abort the waiting transaction for retry. A role or scope edit
followed by a reversal advances the grant twice even when both writes have the same
statement time. When the server clock moves backwards, the version can be later than the
wall clock. A timestamp outside the finite PostgreSQL range causes the write to fail.

A private append-only table reserves each grant UUID. Its primary key serializes competing
claims across companies and transactions. The trigger reserves the UUID after an actual
insert, so an `ON CONFLICT` path that skips insertion never creates a reservation. The grant,
reservation and membership audit write commit or roll back together. Revocation leaves the
reservation in place. An insert using a retired UUID fails with `23505` even with service-role
access, and a valid re-invitation creates a fresh UUID. The registry retains the company
associated with each reserved ID for internal provenance and has no cascading references.
Application roles cannot read or write it directly.

Migration `20261201002200` uses one PostgreSQL command to take an exclusive membership
lock, backfill the registry, rotate legacy IDs, and install both guards. This keeps
the change atomic during fresh Supabase CLI startup and inside an existing transaction.
The registry reserves IDs from active memberships, membership audit entries and the
Equity proposal and decision journals. It relies on retained history for identities
removed before installation.

Legacy membership audit entries record permission changes without exact grant timestamps.
Earlier versions can exist only in an open access form. The migration assigns every
active grant a new UUID and preserves its user, company, role, scopes, timestamps and
creator. Both UUIDs are reserved. The append-only `membership.identity.rotated` audit
entry uses the new UUID as its resource ID and records the previous UUID in
`details.previous_membership_id`. Existing journals and audit entries stay intact.
Users reload open access forms and record new proposals or decisions where needed.
Nonfinite active versions or a UUID collision with the registry abort the entire migration.

Schedule the migration during a quiet period for invitation and access changes.
An invitation acceptance can hold a company lock while waiting for membership access.
The migration locks memberships and can then wait for that company while recording its
audit entry. If PostgreSQL aborts the migration with a deadlock, the entire change rolls
back. Let the competing transaction finish, check migration history and retry the pending
migration. If the invitation transaction was aborted, reload its status before trying again.

Existing membership and approval APIs continue to use `timestamptz` at microsecond precision.
There are no dependency, configuration or licence changes.

The rollback-only SQL suite checks repeated and backwards statement times, edits and
reversals, stale approvals, failed service-role restoration, re-invitation, role denials
and audit evidence. The disposable database runner applies the upgrade without an outer
transaction. It checks historical ID reservations, equal-version reinstatement,
stale access forms after a clock correction, audit continuity and concurrent membership
changes in a local PostgreSQL container with networking disabled.
[Race test runner](../scripts/db/equity_decision_races.sh)
