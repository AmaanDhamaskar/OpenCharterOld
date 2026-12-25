# Interactive agent history access

Migration 05200 adds read-only discovery and private binding verification for interactive runs.
A sensitive release also requires a separately confirmed entry in the existing audit log.

## Discover a workspace's runs

The web server calls `list_agent_history_runs` with the user's current Supabase bearer and
the verified company, actor, membership ID, exact membership version and workspace. The
result contains only `run_id`, `workspace_scope`, `task`, `status` and `created_at`.
The initiating actor and original grant must match, including the version down to the
microsecond. A tenant administrator sees only runs they initiated. A deleted or edited grant
closes access to its old runs. Reissuing the grant leaves those runs inaccessible.

Start without a cursor and choose a page size from 1 to 50. The default is 25. Results are
ordered by newest `created_at` and then highest `run_id`. To continue, pass the final row's
exact timestamp and ID as `p_before_created_at` and `p_before_run_id`. Preserve timestamp
strings through the API. A short page or empty page ends pagination. A cursor must belong to
the same actor, grant and workspace. Runs created after the first page can appear ahead of
its cursor. Restart the list to see them.

Terminal runs remain discoverable. Scheduled runs and interactive rows that lack original
registration provenance are excluded. A live second session for the same user can inspect
history with the original grant. The current bearer authorizes the read. The historical
session ID is retained solely as provenance. [T07 run authority](agent-run-authority.md)

## Verify a binding and release a history read

1. Create the private `createAgentHistoryAccess` helper and call `verify` with the
   interactive `{ run, runId }` selection, viewer bearer and release abort signal. The
   helper verifies the bearer with Supabase Auth, then sends verified claims and the
   selected company, actor, grant, workspace, exact task and run to T105's
   `verify_agent_history_binding` service RPC. T105 checks the viewer's live session and
   the original grant, including its microsecond version. The helper matches the reply
   against the entire selection. It returns the immutable request ID and original
   session ID in `registration` and keeps the current session in `viewerClaims`.
   Detail verification works after settlement and expiry of the registration retry window.
2. Recover and authenticate the complete bounded T60 prefix under that binding with the
   current viewer's bearer. Match the original request ID and session against the exact
   registered T39 request used to validate T93's frame context. Obtain the original command
   only from independently authenticated provenance. The database stores its identity,
   while the T93 context also depends on the exact canonical request bytes. Withhold any
   data whose complete provenance cannot be established. Keep both session IDs, private
   bindings, journal data and raw checkpoints within the worker.
3. Pass `registration`, `viewerClaims` and `readReceipts` to T126 alongside the
   authenticated T124 recovery for a closure. The adapter accepts only the pinned
   T105 binding and claims. It rechecks the bearer and registration, then calls the
   scoped T123 RPC with the service credential. The response is limited to 64 KiB and
   T126 validates its full action chain. Recheck current resource access under the
   viewer's grant. Verify the exact referenced
   tenant, workspace, version or revision, privilege and visibility through read-only
   resource paths. Bind each action, review, decision, replacement and execution receipt to
   its exact company and run. Use committed T92 outcomes. T100 requires the original reviewer's
   live session and the exact live admin grant used for the review. T114 requires the original
   initiating session and confirms only an eligible pending root proposal on a running
   interactive Compliance closure. For an edit, verify the distinct replacement's exact parent
   action and decision, then check both original and replacement evidence under the current
   viewer's permissions. Keep unavailable evidence and its identifying references out of the
   response. Run status alone cannot establish a decision, an execution outcome or the existence
   of an eligible pending action.
   [T100 review receipts](agent-inbox-reads.md#recover-the-reviewed-snapshot-and-its-outcome) ·
   [T114 pending proposal confirmation](agent-actions.md#confirm-a-pending-proposal-for-the-initiating-user)
4. Call `auditRead` with the recovered head and the release signal after validating the
   evidence. It rechecks the viewer and registration, generates a new audit UUID, and
   calls `record_agent_history_read` for that exact binding and head. It then calls
   `confirm_agent_history_read` in an independent request with the same arguments.
   If the write reply was lost, confirmation still requires the original UUID and
   the bound head. If both replies arrive, their audit timestamps must also match to the
   microsecond. A denial, malformed receipt or unconfirmed write withholds the read.
5. Use `recheck` to verify the same bearer and exact registration after waits. Require
   the committed audit and final authority, resource and head checks before returning
   a sensitive projection. Check cancellation and bearer expiry at handoff and clear
   plaintext buffers. Keep the helper, claims, registration and receipts private.
   The history path does not acquire an invocation, resume the graph,
   append journal events or call T36's active-run tools. T50 exposes only the scoped
   references and T106's filtered projection.

Both audit RPCs check the same current session and immutable run binding. The run share
lock orders their head check with journal appends. The audit attributes the read to the
viewer and records the run, head and viewer session. PostgreSQL snapshot visibility and
the stored writer transaction ID prevent a write transaction from confirming its own row.
A dropped or rolled-back audit leaves nothing to confirm. A changed head or stale grant
invalidates confirmation. The new audit category is private and the service role has
access through the scoped RPCs. [T60 recovery](agent-journal.md)

## Deployment

Apply migration 05200 after migrations 05150 and 05160, and migration 05220 for
closure receipts. Configure the worker's existing `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` for the same Supabase
deployment. Use a commit-only PostgREST gateway. The worker requests commit mode
and rejects an explicit transaction preference other than commit. It uses a separate
connection for each scoped service request and does not follow redirects. The helper
adds no configuration, dependencies or storage tables. OpenCharter uses
AGPL-3.0-or-later and the existing Zod dependency uses MIT.

Run `pnpm test:db` on isolated Supabase for rollback coverage. The disposable
`pnpm test:e2e:auth` runner verifies the worker helper with two live sessions of a
fictional user. It also verifies recovery after discarding a committed write's
reply and rejection after an audit rollback or a journal append.
[Rollback tests](../supabase/tests/agent_history_access.sql) ·
[Transaction tests](../scripts/auth-browser-history.mts)
