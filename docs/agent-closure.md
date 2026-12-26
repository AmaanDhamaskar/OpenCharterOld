# Approved obligation closure

Migration 04500 defines the `execute_obligation_closure` effect routine. Migration 04650
limits production execution to `execute_agent_action_job`, which checks the active job lease
and delegates to the effect routine. The routine derives the obligation, expected revision,
evidence pair and approver from the exact recorded proposal and decision.
[Decision jobs](agent-decision-jobs.md) · [Proposals](agent-actions.md) · [Human decisions](agent-decisions.md)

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

Retry a lost response through the fenced worker procedure using the same job, run, action and
decision. The effect routine returns the original receipt with no new writes. The worker needs
a valid lease and current job authority, including when fetching a receipt after approval expiry.
An uncommitted attempt leaves the approval available for a fresh authority and resource check.
A preceding human closure makes an unexecuted approval unavailable.

The private execution journal denies direct reads and writes. Migration 04500 uses existing
configuration and adds no dependencies. The repository is licensed AGPL-3.0-or-later.
[Database tests](../supabase/tests/agent_closure.sql)
