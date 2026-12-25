# Read interactive history in the private worker

Construct `createWorkerAgentHistory({ env, companyKeys })` in the worker and
call the returned function with `{ selection: { run, runId }, accessToken,
signal }`. The viewer supplies a current Supabase bearer and an exact
interactive selection. The worker verifies the viewer independently and
obtains the original registration from T105. A second session for the same
actor can read with the unchanged original grant. The original session is
used only to authenticate historical evidence, including large assistant
outputs.

The worker recovers the encrypted prefix through T120's read-only operations
and validates T104/T124 lineage without resuming the graph, initializing a
key or acquiring an invocation. It checks the current sources for an
assistant projection through T127. For closures, T126 checks the exact
proposal, each eligible evidence version, ordered replacements, decisions
and any committed execution against fresh T123 receipts. These checks also
apply to terminal runs. T36's active readers keep their invocation requirement.

The worker records a T105 read audit for the recovered head and waits for
independent confirmation. It then authenticates the journal again and
compares the head, references and committed status with the recovered
snapshot. After recovery, it rechecks the T105 binding. For assistant history,
the worker takes a T133 resource snapshot before the final T127 checks. It
then supplies the same selection and snapshot state to T133 to confirm the
sources did not change during those checks. For closure history, the worker
compares the final T133 receipt, including every replacement, with the T123
receipt validated by T126. A status-only prefix uses a selector with no
resource identifiers.

The final T133 request checks the exact grant, viewer session, confirmed audit,
head, status and resources together. The worker validates the response binding
and checks cancellation, the deadline, bearer expiry and any live proposal
expiry before returning. It makes no further requests during handoff.
The journal adapter and recovery clear plaintext buffers once consumed.
The release function has a 90-second ceiling and accepts an earlier caller
deadline through the signal.

The projection includes the run ID, workspace, task and verified run status.
An assistant entry shows the original command and any accepted Compliance
selection, the recorded tool selection, and the validated output and its
citations after successful settlement. A closure entry shows the original
input and ordered action proposals with their evidence, decision actor and
time, replacement links and verified execution where present. An interrupted
closure with no recovered proposal and matching receipt returns run status
without input or action details. The result excludes session and grant
details, journal references, checkpoints, raw receipts and job identities.

## Configuration

Use `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` for the same deployment. Provide the company key
wrapper from the worker's existing `APP_ENCRYPTION_KEY` configuration. The
journal and history service RPCs use the verified commit-only gateway. Apply
migration 05230 for the release RPC. Its request is bounded to 8 KiB and its
UTF-8 response to 64 KiB. Vault citations additionally require the existing
Vault commit-only gateway configuration for audited exact-page reads. The
factory returns `null` when its required Supabase adapters cannot be configured.

## Private HTTP route

The worker serves `POST /agent/history` on its existing loopback listener.
Follow the [history contract](agent-history-contract.md) for HTTP/1.1,
the exact `{ run, runId }` request, required headers and T134 framing. The
broker sends the deployer's `WORKER_SECRET` and the viewer's current Supabase
bearer independently. The worker recovers the original registration itself.
Keep the selection, bearer and broker secret on the authenticated server.

Activate the route with `WORKER_AGENT_HISTORY_ENABLED=1` and a `WORKER_SECRET`
of 32 to 128 Base64url characters. Follow the
[commit-only gateway verification](agent-invocation-guard.md#verify-the-deployment-gateway)
and set `AGENT_INVOCATION_COMMIT_ONLY_GATEWAY` to the exact
`NEXT_PUBLIC_SUPABASE_URL` for the verified deployment. In the isolated
deployment, exercise a synthetic history audit on every serving path with
and without `Prefer: tx=rollback`. Confirm that a separate transaction can
see the same audit for the exact run and head in both cases. Clear the
verification setting and restart before changing routing or transaction
settings. An unset switch or missing or invalid configuration leaves the
history route unavailable. History activates independently of live dispatch
and polling.

Use loopback HTTP locally and the existing deployment-controlled private
HTTPS proxy for server-to-worker routing. Keep the worker listener private.
Forward the original headers and exact content length. Disable compression,
caching, redirects, retries and request, header and body logging at the proxy.
Allow the full 90-second route deadline. An earlier caller abort or bearer
expiry ends the exchange. The worker sends one bounded response after the
T106 release checks and T134 validation, then closes the connection. The web
adapter checks the declared length and clean EOF before using the detail.
Failure responses on the route are empty and carry `Cache-Control: no-store`.

## Run history in the web application

Enable `WEB_AGENT_HISTORY_ENABLED=1` for the T135 web server and configure
`VAULT_WORKER_ORIGIN` and the same broker secret. T50 uses T132 for the
authenticated list and to resolve the chosen run, then calls the T135 detail
operation with that server-side selection. The web server rechecks the viewer
and grant before releasing detail. Exercise the path with fictional runs
through the isolated browser deployment, including loss of access after a
run was listed. Render the returned detail as escaped data and handle source
navigation through its independent authorization path.

OpenCharter uses AGPL-3.0-or-later and the existing Zod dependency uses MIT.
There are no new dependencies or migrations.

[History access](agent-history-access.md) · [Encrypted recovery](agent-history-recovery.md) ·
[Closure receipts](agent-history-actions.md) · [Current resources](agent-history-resources.md) ·
[Release snapshot](agent-history-release.md)
