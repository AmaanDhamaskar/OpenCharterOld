# Private worker closure invocation

Create `createWorkerClosure(options)` inside the private worker. The caller
supplies the bounded T39 request bytes, the trusted T82 registration with the
original verified session ID and current bearer, and an abort signal. The
registration must come from a deliberate server-authorized selection. The
worker matches the full registered command, run and original request ID. It
rechecks the initiating session, current Core grant, displayed open manual
obligation revision and exact nonprivileged Compliance evidence version.
A newly uploaded version leaves the deliberately selected version eligible.

T78 holds the original session's exclusive owner for the whole operation.
T27 starts the real T29 approval graph under that owner. The worker uses the
server-issued T07 request UUID as the idempotency key in T80's prepared
proposal. The encrypted checkpoint binds the complete command and request
identity. The bearer and session ID stay out of the checkpoint. T80
independently confirms the submitted proposal through its existing T13
transport.

After a lost reply, the trusted caller supplies the same registration and the
current initiating session. The worker authenticates the existing journal
prefix and compares the saved request before continuing unfinished work.
A lost proposal response retries the same prepared request. An existing
durable pause is verified without another proposal submission. The worker
requires the persisted T29 interrupt to agree with the prepared request and
its saved proposal and rechecks resource access before releasing the owner.

The result describes an authenticated graph pause and gives the proposal's
action ID, displayed revision, evidence and original timestamps. The caller
receives it after T78 confirms release. Current action status comes from the
authorized approvals and decision paths. If the proposal, checkpoint or
release is unconfirmed, the worker withholds the summary. Retrying requires
the trusted original registration and live initiating session. The decision
continuation owns later graph resumes.

Use the existing [worker journal and company keys](agent-journal.md), the
[T78 commit-only deployment gateway](agent-invocation-guard.md) and the
[T80 proposer configuration](agent-proposer.md). The service has a 30-second
request bound and uses fixed error messages. OpenCharter is AGPL-3.0-or-later.
The existing LangGraph, LangGraph Checkpoint and Zod dependencies use MIT
licences. This integration adds no dependencies or environment variables.
