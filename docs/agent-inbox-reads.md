# Agent approvals inbox and decision receipts

Migration 04652 adds two RPCs for the T44 approvals server. Use the verified administrator's
Supabase access token, company ID, actor ID and exact membership ID and version. Preserve the
membership timestamp as a string with its full microsecond precision. Both calls check the
current account, session, admin grant and Compliance access. They read proposal metadata and
existing receipts under those checks. [Human decisions](agent-decisions.md)

## Pending actions

Call `list_pending_agent_actions` with `p_limit` between 1 and 50. The default is 25. The
first call omits the cursor. For the next page pass the last row's exact `proposed_at` and
`action_id` as `p_before_proposed_at` and `p_before_action_id`. The cursor is exclusive.
Results are ordered newest first by timestamp and action ID. A short page ends the scan.
Each page uses a fresh snapshot, so intervening decisions and expiry can remove entries.

A row describes an undecided action within its validity window, on a queued, running or
succeeded run. It refers to the current open manual obligation revision and the exact
evidence version of a nonprivileged Compliance document in that company. The original
evidence remains eligible when a newer version is added. The row contains the company,
action, originating run and proposer IDs, effect, obligation ID and revision, evidence IDs
and proposal and expiry times. Use the existing authorized resource readers for display
details. An administrator opens a separate `review_agent_action` before deciding an action.

## Recover an exact outcome

Call `read_agent_action_outcome` in a fresh request after an uncertain decision response.
Pass the original `p_action_id` and `p_review_id` with the same actor, session and exact
grant used for review. Pass `p_decision_id` when known. When the decision response was lost,
omit that ID to find the decision made by the same actor on that exact review. Check the
returned company, action, review, reviewer, decision and expected choice before using a
receipt. The call requires live access to the original evidence.

| Status        | Meaning                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `pending`     | The exact review exists and no decision has committed. The action is currently eligible for review.                      |
| `approved`    | The exact approval has committed and the run, obligation and original evidence checks passed for this snapshot.          |
| `executed`    | An execution receipt has committed for the exact approval. The response includes its ID and time.                        |
| `rejected`    | A rejection has committed for the exact review.                                                                          |
| `edited`      | The original action has a committed edit. The response includes the linked replacement ID when its evidence is eligible. |
| `expired`     | The action window has elapsed without execution. A committed approval, if any, remains in the response.                  |
| `unavailable` | The run or obligation revision has changed. The response retains a matching committed approval when present.             |

A missing or mismatched review, supplied decision ID or evidence pair returns `P0002`. A
decision rolled back before commit leaves the review and a null decision on lookup by review.
A stale grant, inactive account or expired session returns `42501`. An edit's replacement
has its own action, review and decision IDs. Use those IDs for its independent outcome lookup.
The worker checks the proposer's current grant and the job lease before executing the action.

## Recover the reviewed snapshot and its outcome

Migration 04820 adds `read_agent_action_receipt` with the same parameters as
`read_agent_action_outcome`. The response binds three fields in one database snapshot.

- `proposal` reproduces the original `review_agent_action` response. It includes the company,
  action, run, initiating actor and exact originating grant, effect, obligation revision, evidence
  pair, proposal times, and the review ID, reviewer, exact reviewer grant and review time.
- `outcome` has the same fields and status as `read_agent_action_outcome`. An approval and its
  execution remain separate outcomes.
- `replacement` is null for outcomes other than edits. For an edit it contains `company_id`,
  `action_id`, `parent_action_id`, `parent_decision_id`, `evidence_document_id` and
  `evidence_document_version_id`. Compare these to the original decision and selected edit evidence.

Compare the entire returned `proposal` with the submitted review snapshot, including both grants
and the exact timestamp strings, before accepting an outcome. For edit recovery, the linked
replacement evidence remains available after an independent decision, execution or expiry as long
as the exact document version still qualifies as nonprivileged Compliance evidence. The original
and linked replacement evidence are both required for an edit receipt. Ineligible evidence returns
the same `P0002` as a mismatched review or decision. The earlier outcome RPC still returns
`edited` with a null replacement ID when replacement evidence is ineligible.

The original review binds the live administrator, session and exact grant on every lookup.
A replacement decision still requires its own review and the existing decision RPC.
[Migration](../supabase/migrations/20261201004820_agent_action_receipts.sql)

The RPCs return IDs and timestamps without session IDs, lease tokens or document content.
The read path acquires the existing authority locks and leaves proposals, journals, queue jobs
and obligations untouched. Approval and execution remain in the existing guarded routines.
[T14 and T68](agent-decision-jobs.md) · [T77](agent-invocations.md)

Both migrations use existing configuration and add no dependencies. The repository is licensed
AGPL-3.0-or-later. Run the rollback suite with `pnpm test:db` on isolated Supabase. Run
`bash scripts/db/agent_run_authority_race.sh --inbox` for the separate-session tests on disposable
PostgreSQL.
[Migration](../supabase/migrations/20261201004652_agent_inbox_reads.sql) ·
[Database tests](../supabase/tests/agent_inbox_reads.sql)
