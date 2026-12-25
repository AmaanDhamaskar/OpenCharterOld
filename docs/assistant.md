# Assistant in the workspace

Open **Agent** in the toolbar or choose **Open assistant** from the
command palette with Ctrl+K or Cmd+K. Choose a workspace and a request
each time. The panel stays open across authenticated navigation. It
clears requests, answers and source dialogs when the route or history
entry changes, the page is hidden or the user signs out. Opening the
panel or returning to an open panel checks access against the current
session. Closing returns keyboard focus to the control that opened it
when it can receive focus, with **Agent** as the fallback.

Search for document evidence or draft a record summary within one
workspace. Equity can answer outstanding and fully diluted share
questions for the current posted revision and today's UTC cutoff.
Compliance can review open obligations. Each panel choice uses the
existing interactive grant. The broker checks that grant independently
when the request is sent and before releasing its result. A cancellation
clears the pending result. An incomplete answer indicates missing or
partial evidence.

In the assistant, choose **Compliance** and follow **Choose an obligation to
propose closure**. You can also open an open manual obligation directly from
Compliance. Choose **Propose closure**, then select an eligible evidence document
and the exact version. Documents outside Compliance and privileged documents are
excluded. Historical versions remain eligible when the exact version is available.
**Review proposal** shows the displayed obligation revision, document and version
identifiers, and proposed effect. **Submit proposal** sends that selection through
the authenticated web broker to the worker. The broker requires a single-use
confirmation of that exact command under the original session and grant.
Confirmations expire after one minute. Serve the selection action and the
broker POST from the same Node web process, as for assistant source references.
An expired confirmation or process restart requires a fresh selection.
The worker records a proposal for separate approval. The obligation stays open.

If the selection or access changes before submission, reload the obligation and
select again. After sending a proposal request, stopping or leaving can interrupt
the response even if the worker records the proposal. A failed response can also
leave the outcome unknown. The proposal page shows an unresolved submission
warning when you return in the same browser tab and session storage is
available. Wait until the outcome can be verified before submitting another
proposal for that obligation. The proposal flow uses the same broker and worker
configuration below.

Open a citation to inspect the exact verified ledger posting or document
span. A citation carries an opaque reference in memory and expires after
two minutes. It requires the original authorized session and workspace
at the time of opening. See [assistant sources](assistant-source.md) for
details on same-process routing and source availability.

Follow the [web broker instructions](agent-web.md) and the
[private worker instructions](agent-private-route.md). Set
`WORKER_AGENT_RUN_ENABLED=1` in the private worker and configure the
shared broker secret and origin. Leave `LLM_ENABLED=0` for a deterministic
walkthrough. Verify the [Vault](agent-vault-reader.md#deployment-and-verification)
and [invocation](agent-invocation-guard.md#verify-the-deployment-gateway)
commit-only settings against the actual gateway before enabling them.

`pnpm test:e2e:auth` provisions a disposable loopback database, the
production Next.js server and the production worker. The runner verifies
durable gateway commits and checks the private route before and after
explicit activation. It uses fictional Lumen OCF and sealed fictional
Vault fixtures with model access disabled. Existing OpenCharter code
uses AGPL-3.0-or-later. React, Zod and Playwright are MIT, MIT and
Apache-2.0 respectively. This integration adds no dependencies.
