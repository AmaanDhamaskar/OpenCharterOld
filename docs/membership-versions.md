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

Migration `20261201002200` takes an exclusive membership lock while it reserves IDs from
active memberships, membership audit entries and the Equity proposal and decision
journals. It preserves the stored version of an active grant unless an exact Equity record
contains a later timestamp for that UUID. In that case, it advances the active version past
the recorded timestamp and the existing authority checks require a fresh version.
Nonfinite active versions or an exhausted timestamp range abort the migration transaction.
The migration relies on retained history for identities removed before installation.
Legacy membership audit entries record permission changes without their exact grant
timestamps, so the migration cannot reconstruct those earlier timestamps. A proposal or
decision whose recorded version equals the active version at cutover keeps that binding.
To rely on an approval recorded before this migration, its grant identity must have been
continuous since it was recorded. If that history is uncertain, the actor must obtain a
fresh grant version and record a fresh approval. Exact versions observed under the new
trigger remain distinct across subsequent committed changes.

Existing membership and approval APIs continue to use `timestamptz` at microsecond precision.
There are no dependency, configuration or licence changes.

The rollback-only SQL suite checks repeated and backwards statement times, edits and
reversals, stale approvals, failed service-role restoration, re-invitation, role denials
and audit evidence. The disposable database runner checks legacy backfill and concurrent
membership changes on a local PostgreSQL container with networking disabled.
[Race test runner](../scripts/db/equity_decision_races.sh)
