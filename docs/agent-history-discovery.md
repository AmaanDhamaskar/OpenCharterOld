# Agent history discovery on the web server

T50 can call `listAgentHistoryRuns({ companyId, workspace, limit?, after? }, signal)`
from the server. The company and workspace select the view. T82 verifies the current
Supabase session, active company, actor and exact workspace grant. T105 limits pages to runs
the actor initiated under that grant version, including terminal runs. After reading a
page, the server verifies the same session and selected company. A final one-row T105
request checks the live session and exact grant together, even when the page is empty.

The page contains `runs` and `next`. Each row has `run_id`, `workspace_scope`, `task`,
`status` and `created_at`. Use the `next` object as `after` to continue with the same
company and workspace. It carries `createdAt` and `runId`. A short or empty page returns
`next: null`. A full final page can yield an empty follow-up page. The default limit is
25 and the allowed range is 1 to 50. Both the timestamp and UUID sort descending.
Keep all six UTC fractional digits in cursors to distinguish runs created within the
same millisecond. Configure PostgREST to allow at least 50 rows per request.

For detail, call `authorizeAgentHistoryRun({ companyId, workspace, task, runId }, signal)`
for the selected run. It checks the exact interactive task grant and verifies the run
in a fresh scoped T07 read. Treat the URL, run list and cursor as selectors. On the server,
call `getWorkerInput()` for the pinned `{ selection: { run, runId }, bearer, expiresAt }`
and use the same abort signal and selected run for T131. The expiry is in milliseconds.
Use T131's authorized projection after it verifies the original run, resource access
and required audit. Then await `recheck(signal)` immediately before releasing the projection.
The detail authorization and recheck both verify the original session and selected company
before a final T07 read. That read checks the live session, exact grant and task together
and confirms the run's immutable creation time. Keep the authority object and worker input in server
memory. Release only T131's verified projection and the discovery page where applicable.

The helpers use the existing Supabase URL and public key and the verified user's bearer.
Each operation uses the existing ten-second T82 deadline and uncached requests. List
replies are bounded to 16 KiB and the requested number of rows. A supplied PostgREST
response range must agree with the decoded row count. Failures throw `AgentRunError`
with one of `invalid_request`, `unauthenticated`, `forbidden`, `unavailable`,
`cancelled` or `timeout`. Return fixed, appropriate UI errors.

This change adds no dependencies or environment variables. The adapter uses the
repository's AGPL-3.0-or-later licence and the existing MIT-licensed Zod dependency.
[T105 discovery and audit](agent-history-access.md) · [T82 authority](agent-web-run.md)
