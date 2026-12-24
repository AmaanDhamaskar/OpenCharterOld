# Worker budget for sweep explanations

The private worker can bind the optional T35 explanation callback through
`createWorkerSweepExplainer`. Pass the T78 ownership object from the live job
callback and the verified T57 binding for that exact invocation. Pass the
binding fields from the receipt, including its company, run, job, invocation,
attempt, detector and enrollment version. The worker pins the enrollment and
grant snapshot for that owner and normalizes the membership timestamp to UTC
with all six fractional digits. T58 and T112 supply this handoff after reading
and checking the protected projection. The graph receives only the explanation
callback.

Before the first bind, T78 reads the first T57 page with a limit of one.
It compares the database enrollment with the supplied binding under
fresh ownership checks and pins the verified enrollment for that owner.
The page items and targets stay inside the private transport boundary.
T112 handles pagination and reviewed evidence.

The T78 guard adds the lease token, invocation ID and fence to the two T56
budget calls. Both use the same fixed commit-only gateway and service
credential as invocation verification. The database rechecks the current
enrollment, actor and membership against the original immutable run before the
budget transaction and checks ownership expiry before committing. The worker
also verifies ownership before and after each accounting request. Interactive
sessions, interactive jobs and decision jobs cannot obtain this callback.

Use the normal worker model settings. Sweep wording selects the `drafting`
route, inheriting the default route when no override is configured. T110 only
prepares the detector's fixed wording choices and exact T35 operation ID.
T18 calculates exact reservation and settlement amounts from that same
settings snapshot. T56 enforces the configured run limits and the shared
company UTC-month ceiling. The worker needs the existing
`AGENT_INVOCATION_COMMIT_ONLY_GATEWAY` opt-in for the verified
`NEXT_PUBLIC_SUPABASE_URL` and its existing Supabase credentials. There are no
new settings or dependencies.

Only a new matching reservation with a separate committed confirmation permits
provider I/O. T56 budget receipts require exact safe integer amounts in the raw
JSON. A recovered or duplicate operation ID never starts a second attempt.
After dispatch, the worker reports verified usage, retains the maximum for
uncertain usage, and halts spending for invalid usage or overruns.
A local run halt spans all configured model routes, including after an
unconfirmed settlement. The durable halt covers the call's original company
month. An exact settlement retry can recover a lost reply while ownership
remains current. If authority is lost or no settlement commits, the maximum
remains accounted for. The graph uses its deterministic wording if any check
fails, including when provider transport is unavailable, output is cancelled
or settlement cannot be confirmed. Accounting cancellation and deadlines
bound the individual requests. The worker waits for protected accounting
cleanup and checks ownership with the invocation signal before the sweep
continues. T78 still stops the sweep if authority expires or verification
fails.

The worker sends no provider credential, bearer, prompt or model response to
the budget procedures. Transport authority stays inside the private worker
and is never added to graph state. The existing billing record stores
accounting and the reserving invocation ID. The code uses Zod and LangChain
Core (MIT), and OpenCharter uses AGPL-3.0-or-later.

[Database metering](sweep-metering.md) · [Invocation gateway](agent-invocation-guard.md) ·
[Fixed wording preparation](sweep-model-preparation.md)
