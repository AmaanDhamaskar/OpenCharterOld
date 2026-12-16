# Approved obligation closure

Migration 04500 adds the worker-only `execute_obligation_closure` RPC. Supply the company,
originating run, exact action and approving decision IDs from trusted records. The RPC derives
the obligation, expected revision, evidence pair and approver from the recorded proposal and
decision. Call it in a read committed transaction through the existing worker service credential.
[Proposals](agent-actions.md) · [Human decisions](agent-decisions.md)

On first execution the database checks that the original interactive Compliance run is queued,
running or succeeded. The proposer and approving administrator must still hold their exact recorded
company membership IDs and versions and have active accounts. A restored or reissued grant has a
different version or ID. Review and decision require the administrator's verified session.
Execution uses the durable approval and can run after that session ends.

The database rechecks the approval window after acquiring the resource locks. The obligation
must still be open at the approved revision, and the exact version must belong to the reviewed
nonprivileged Compliance document. A newer document version leaves the reviewed version eligible.
Any change to the obligation revision requires a new proposal and approval.

Completion increments the obligation revision and records the approved evidence. The approving
administrator is the completion, event and audit actor. The existing Compliance history event
retains its before and after state and evidence link. The execution audit links the action,
decision, run, obligation and immutable receipt. All writes commit in one transaction.

Retry a lost response with the same four IDs. The database returns the original receipt, even
after expiry or a subsequent loss of authority, with no new writes. An uncommitted attempt leaves
the approval available for a fresh authority and resource check. A different decision, action or
run cannot use the receipt. A preceding human closure makes an unexecuted approval unavailable.

The private execution journal denies direct reads and writes. Migration 04500 uses existing
configuration and adds no dependencies. The repository is licensed AGPL-3.0-or-later.
[Database tests](../supabase/tests/agent_closure.sql)
