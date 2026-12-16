# Private worker action executor

Use `createAgentActionExecutor` in `apps/worker/src/agent/actions` from the private worker.
Pass only an `action_resume` claim received from `claim_agent_job` for the worker's configured
company. The claim identifies the company, run, job, decision and active lease. The executor
resolves the exact reviewed action attached to that immutable decision through T68. The
database derives the obligation, revision, evidence and approver from the recorded review and
approves access under the current lease and grants. The executor accepts no browser or model
payloads. Keep the claim and lease token in the worker.
[Decision jobs](agent-decision-jobs.md) · [Approved closure](agent-closure.md)

The executor returns `rejected`, `edited` or `expired` from a verified resolution without
requesting an effect. An edit identifies a replacement whose own decision and job are required.
An approved or previously executed action uses only `execute_agent_action_job`. The executor
matches T15's receipt to the resolved company, run, action, decision and approver. It then calls
`resolve_agent_action_job` in a separate request and requires the same reviewed action and
execution ID in the committed `executed` state. Only then does the caller receive the execution
ID and receipt. T15 records the identity atomically with the obligation closure, history and audit.

The executor returns `unavailable` for an invalid claim, a lost lease, a database denial, a
timeout or a response that fails validation or confirmation. This outcome also covers a commit
whose response was lost. A retry begins with fresh resolution of the same job under its valid
lease, including a newly claimed lease when T30 allows it. The fenced execution RPC returns the
original T15 receipt after a commit and checks current authority before any uncommitted effect.
The caller owns lease settlement and may use the confirmed receipt to resume the interrupted run.
[Job lease recovery](decisions/0021-agent-queue.md)

The executor uses the worker's `NEXT_PUBLIC_SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY`. Configure the canonical HTTPS origin, or HTTP on `127.0.0.1` for
local Supabase, with read committed transactions. Requests use a ten-second timeout by default.
Invalid configuration disables the executor. The transport accepts bounded JSON responses from
the configured origin and keeps credentials, lease tokens and database error bodies out of
results and logs. This change adds no configuration keys or dependencies. It uses the existing
MIT-licensed Zod dependency and the repository's AGPL-3.0-or-later licence.
