# Verify a history release in one database snapshot

Migration 05230 adds `verify_agent_history_release` for the private T106 worker.
The service role calls it through the existing commit-only PostgREST gateway at
read-committed isolation. T105 locks the exact original membership version,
live viewer account and session, and interactive run in company-first order.
The worker supplies the expected registration, run status and journal head.
T105 confirms the immutable audit for the same viewer and head and rejects
audits written in the calling transaction. The locks protect authority,
status and the head through the resource check. The resource state comes from
one statement after any lock wait. T123 supplies that statement for closures.
The RPC rechecks session and bearer expiry before returning. It has no write,
invocation, job lease or action execution capability.

## Request

Send a JSON body of at most 8 KiB from the worker. Use these RPC arguments.

| Argument | Contract |
| --- | --- |
| `p_company_id`, `p_actor_id`, `p_membership_id` | Exact T105 UUIDs |
| `p_membership_updated_at` | The original grant timestamp preserving all microseconds |
| `p_workspace_scope`, `p_task` | The exact registered interactive workspace and task, each at most 32 bytes |
| `p_run_id`, `p_request_id` | Exact UUIDs from the worker's T105 registration |
| `p_verified_claims` | The T130-verified current viewer's `sub`, `role`, `is_anonymous`, `session_id` and integer Unix `exp`. The database bounds the JSONB text to 512 bytes and checks the session and expiry. The worker verifies the bearer independently. |
| `p_last_sequence`, `p_run_status` | The recovered head from 0 through 2,147,483,647 and exact status of `queued`, `running`, `succeeded`, `failed` or `cancelled` |
| `p_audit_id` | The independently confirmed T105 read audit UUID for the current viewer session and recovered head |
| `p_resources` | One of the strict selections below, with at most 2,048 bytes of JSONB text |
| `p_expected_resource_state` | Omit on the first snapshot. Pass the resulting 64-character lowercase hexadecimal value to require the same state in a later snapshot. |

Use only selectors obtained from authenticated recovery. UUIDs inside resource
selections use canonical lowercase spelling. The value of `p_resources` is one
of the following.

- `{"kind":"prefix"}` returns a status-only snapshot for an empty or interrupted
  prefix without an authorized assistant projection or recovered closure
  proposal. T106 may disclose the already verified run reference and status.
- `{"kind":"assistant","vault":[],"equity_revision":null,"obligations":null}`
  describes an assistant projection. Keep all four fields. For Vault, send at
  most eight `{"document_id":"…","version_id":"…"}` pairs from citations,
  with at most one version per document. Include citations in drafts and
  incomplete results. Keep the same array order on both reads. The task must be
  `vault_read` when the array is nonempty.
  Each pair must match a current nonprivileged version in the bound workspace
  with a supported media type and ready text extraction. The opaque state
  covers the document title and update time, extraction shape and complete
  immutable review decision set. T127 checks the decrypted page and term data.
- Set `equity_revision` for `equity_cap_table` to the original selection's
  decimal revision string, from `"0"` for an empty ledger through
  `"9223372036854775807"`. It must equal the current posting head. T127 still
  checks the civil-date cutoff, ledger contents, and citation roles.
  The `equity_simulation` task has no database resource selector. T127 checks
  a financing draft by deterministic interpretation.
- Set `obligations` for `compliance_obligations` to
  `{"kind":"exact","obligation_id":"…","revision":1,"status":"open"}` or
  `{"kind":"list","status":null}`. Exact selections require a positive
  32-bit integer revision and the exact current status of `open` or
  `completed`. List status is `open`, `completed` or null for both.
  The snapshot covers all matching manual obligations up to 256, including
  their IDs, revisions, due dates and status. Larger selections are denied to
  avoid releasing a partial comparison. This bound also covers lists where
  T127 read only its visible window of 24 rows.
- `{"kind":"closure","action_id":"…","obligation_id":"…","obligation_revision":1,"evidence_document_id":"…","evidence_document_version_id":"…"}`
  requires the exact registered `compliance_close` root proposal. T123 checks
  the whole chain and each exact nonprivileged Compliance evidence version,
  including historical versions that are still eligible. It reports current
  expiry, replacements, decisions, job state and committed executions.

The RPC returns one JSON object with `company_id`, `run_id`, `request_id`,
`audit_id`, `last_sequence`, `run_status`, `resource_state` and
`closure_receipt`. The receipt is null for a prefix or assistant selection.
A closure receipt has the existing T123 shape with at most 32 actions in
root-to-leaf order. A partial or ineligible lineage causes denial. The state
value includes the binding, selection and snapshot. Vault state is ordered by
document UUID and proposal index. Obligation state is ordered by due date and
UUID. The result contains no document contents, session IDs or keys. T106
should reject successful UTF-8 responses above 64 KiB and validate the exact
response shape and binding. Malformed selectors fail with SQLSTATE `22023`.
Authority, audit, stale state, missing resource and over-limit list denials
use `42501`.

## Release through T106

1. Verify the bearer independently using T130 and recover the authenticated
   journal using the T105 registration. Record the read audit for that head
   and independently confirm it. Recheck the full recovered prefix as usual.
2. For assistant data, take a snapshot using the resource selection from
   recovery. Run T127's final audited checks with the same viewer, including
   for interrupted projections and drafts. Use the same selection and pass
   the first state as `p_expected_resource_state` in the final RPC. A
   different state prevents release even when journal head and status stand.
3. For a closure, compare the final snapshot's complete T123 receipt to the
   receipt validated against recovered evidence by T126. Keep the receipt
   private. Withhold release if a `pending`, `approved` or `unavailable`
   action has since passed its expiry timestamp. For a status-only prefix,
   the final RPC suffices after the audit and recovery checks.
4. Release only after verifying the final response and checking cancellation
   and bearer expiry. Treat the database statement as the final state
   observation. A later awaited authority or resource call creates a new
   interval in which that state can change.

Apply migration 05230 after 05220. Use the existing worker service credential
and verified commit-only gateway with T130 cancellation and deadline handling.
No configuration or dependencies are added. OpenCharter uses AGPL-3.0-or-later.

[State decision](decisions/0025-history-release-state.md) ·
[History authority](agent-history-access.md) ·
[Assistant resources](agent-history-resources.md) ·
[Closure receipts](agent-history-actions.md) ·
[Rollback tests](../supabase/tests/agent_history_release.sql)
