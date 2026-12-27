# Governance consent director and source requirements

The private `opencharter_private.governance_consent_requirements` table
stores one declaration per [T52 pending consent revision](signing-consent-storage.md).
The row identifies the exact company, approval, subject, revision number and
revision ID. Both director bindings are required in the same insert. Each
binding contains a distinct person ID, a distinct director appointment ID and
the appointment's exact `updated_at` version. Preserve the microseconds when
serializing these timestamps in UTC. The two positions have no signing order.
The [T27 roster check](signing-roster.md) treats the director pair as a set.

Tenant-qualified foreign keys link both people, both appointments and the
revision to the corresponding records. At insertion the database also checks
that the revision is the current pending head, its exact administrator grant
is live and both appointments still have the declared person, director kind
and version. The historical binding keeps the recorded value after a term or
contact changes. It has one `standard` (Vault) or `sealed` source mode and an
exact count from one through eight. A declaration cannot be added to a
superseded or withdrawn revision. A new authoring decision creates a new
revision. The previous declaration stays available for authorized history.

The private `current_governance_consent_declaration` lookup returns the
complete declaration only for the exact pending head and both still-matching
appointment versions. It yields no row for an absent declaration and never
falls back to a prior revision. Its result contains identity, appointment
versions, source mode and count. Table and function ACLs exclude authenticated
and anonymous browsers and the shared worker role. The declaration is an
intermediate input to signing eligibility. A matching declaration cannot
supply an eligible roster until the exact T65 sources and T66 commitment
verification are available and pass.

## Private service transaction

1. Start a Read Committed transaction and derive the company and operation
   from verified authority. Follow the
   [T51 lock order](signing-contact-history.md#transaction-contract-for-the-signing-service).
   Lock the company with `SELECT ... FOR UPDATE`. In later statements, lock
   each applicable exact live membership row with `FOR SHARE OF m` in grant
   ID order. Compare the company, user, grant ID, full `updated_at` version,
   role and required scopes against the locked rows. For declaration writes
   include the T52 authoring administrator. For reads and later transitions,
   include the authorized caller and every other grant on which the operation
   depends, including the send-decision grant when applicable. Take fresh
   statement snapshots after waiting for locks and hold all locks through the
   state or access audit commit.
2. At authoring, resolve both director terms independently from the company
   record and check that each covers the trusted civil date of the operation.
   Validate the administrator's recorded decision over the exact director and
   source set. In the full flow, compute the T66 commitment and persist it
   with the T52 revision, this declaration, the exact T65 sources and the
   restricted audit in the same transaction. The insert trigger has its own
   company lock and exact T52 grant check as a backstop.
3. Before any signing use, look up the current declaration in a separate
   statement under those locks and load the T52 commitment from that exact
   pending revision. Independently resolve the complete T65 source set and
   verify the mode, count, distinct document identities and exact versions.
   For standard sources, recheck tenant ownership, Vault version and current
   document access, including scope and privilege. For sealed sources,
   recheck the authorized private upload identity, immutable binding,
   artifact version and current access for the operation. Recompute the T66
   commitment from these exact bindings and compare it against the stored
   T52 value. A missing binding, changed approval, revoked access or
   commitment mismatch stops use.
4. Independently resolve current director terms and active contact revisions
   and apply the full T27 roster and document grant checks for the intended
   effect. Commit any scoped access audit before disclosure. Keep contact
   information, source content and the private commitment out of the
   declaration projection and keep private values out of logs, guest
   surfaces, search and Agent inputs. Use fixed errors for failed checks.
   Contention or changed bindings require a fresh locked check.

No configuration or dependencies are added. The existing AGPL-3.0-or-later
licence applies.
