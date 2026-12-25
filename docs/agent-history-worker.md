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
snapshot. After recovery, it rechecks the T105 binding, repeats the resource
or receipt checks and compares the closure receipts. Before release, one
bounded manifest read confirms the exact live grant and checks that the
committed head and status still match, without reopening the encrypted
events. Cancellation, deadline, expiry or failed verification withholds the
result.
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
journal and history service RPCs use the verified commit-only gateway.
Vault citations additionally require the existing Vault commit-only gateway
configuration for audited exact-page reads. The factory returns `null` when
its required Supabase adapters cannot be configured. History transport and
deployment activation are covered by T131.

OpenCharter uses AGPL-3.0-or-later and the existing Zod dependency uses MIT.
There are no new dependencies or migrations.

[History access](agent-history-access.md) · [Encrypted recovery](agent-history-recovery.md) ·
[Closure receipts](agent-history-actions.md) · [Current resources](agent-history-resources.md)
