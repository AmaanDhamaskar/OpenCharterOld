# Agent action decisions

Migration 04400 lets an active company administrator review and decide an exact proposal to close
a manual Compliance obligation. The action must still be pending, within its validity window, and
bound to the current open obligation revision and an eligible Compliance evidence version.
[Proposal storage](agent-actions.md)

## Review and decision

Call `review_agent_action` with the administrator's verified Supabase access token. Supply the
company, actor, membership ID and version, and action ID. Keep the full microsecond membership
timestamp as a string. The response supplies the review ID, database review time, exact effect,
obligation revision and evidence IDs, proposal expiry, originating run and grant, and reviewer
authority. Display the referenced obligation and evidence under existing workspace access checks
and preserve the exact review and action IDs shown to the administrator.

After the administrator explicitly chooses Approve, Reject or Edit, call `decide_agent_action`
with the same company, actor, membership version, action and review IDs. The decision requires
the session that opened the review. The database rechecks the active account, current admin grant,
exact action and resource bindings under locks. Session expiry, grant changes and stale obligation
revisions require fresh authorization or a new valid action. A worker service credential has no
review or decision access.

An edit supplies both the document ID and version ID of a different evidence selection. It
preserves the fixed effect, obligation revision and run provenance, and creates a new pending
action with a new ID and its own 24-hour validity window. The edit decision links the original
and replacement. Open a fresh review to approve or reject the replacement. The original action
is terminal after any decision. A repeat or conflicting decision returns a conflict when the
original obligation revision and evidence remain available. If the revision has advanced or the
evidence is unavailable, the database reports the action as unavailable before checking the decision.

## History and verification

The company-scoped journals retain the review and the decision. The decision and audit entry
share the verified administrator and database timestamp. Direct table access is denied for
every operation. The proposal, review, edit and decision leave the obligation and its evidence
and event history unchanged. Migration 04650 commits a continuation job with each decision.
[Worker continuation](agent-decision-jobs.md)

The rollback suite runs with `pnpm test:db`. This migration adds no deployment configuration
or dependencies and uses the repository's AGPL-3.0-or-later licence.
[Database tests](../supabase/tests/agent_action_decisions.sql)
