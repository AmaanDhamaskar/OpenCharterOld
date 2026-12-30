# Private agent job polling

The Node worker polls the T30 queue alongside document extraction. Each worker
process claims one job at a time for one configured company and waits one
second between polls. Multiple processes can serve that company. PostgreSQL
serializes claims and gives each attempt its own 120-second lease.

## Enable polling

Set these variables on the private worker, then restart it.

| Variable | Value |
| --- | --- |
| `WORKER_AGENT_POLL_ENABLED` | `1` to enable. Unset, empty or `0` disables polling. |
| `WORKER_AGENT_POLL_COMPANY_ID` | Company UUID scoped to all claims, settlement calls and key reads. |
| `WORKER_AGENT_COMPLIANCE_TIME_ZONE` | IANA time zone for the Compliance jurisdiction, such as `America/New_York`. |
| `WORKER_AGENT_COMPLIANCE_LEAD_DAYS` | Whole number of calendar days from 0 to 365. |

Set the existing Supabase URL, anon key, service-role credential and
`APP_ENCRYPTION_KEY` on the worker. Verify the commit-only gateway and set
`AGENT_INVOCATION_COMMIT_ONLY_GATEWAY` as described in the invocation guard
deployment instructions. Check claim and retry RPCs through the same isolated
serving path, including with a rollback preference. Use an independent
database connection to confirm the exact job state after each call. Invalid
opt-in configuration stops startup with a fixed diagnostic.

## Run and recover

Both sweep kinds use the T37 runner. Compliance uses the configured time zone
and lead interval with the current instant. An action decision uses T92 and the
authenticated pause, decision lineage and execution receipt. Both paths pass the
exact claim, including its microsecond timestamp, to T58. T58 requires a
separately committed T117 verification. T78 and the protected RPCs continue to
check current authority and the lease through each sensitive operation. Both
runners resolve the canonical Vault key through the leased journal RPC. A first
eligible sweep can initialize the key and confirm the committed row. Decision
recovery reuses the key that protected the interactive pause. The interactive
HTTP route requires a live user session. A polled interactive job
fails through T30 after verification of its exact claim. Polling keeps no user
sessions and opens no listener.

The sweep adapter and the intermediate and final decision settlements complete
the current job atomically. A decision that releases its invocation while waiting
for a durable pause uses T30 retry under a separately reverified lease. The queue
applies delays of 5, 10 and 20 seconds and marks a fourth failed or expired
attempt terminal. Revoked accounts or enrollment prevent further protected work.
On ambiguous delivery, the next ordinary claim checks committed queue state.
Recovery proceeds only if the database issues a fresh eligible lease. The
runners verify journal state and committed receipts on recovery.

The local polling deadline is monotonic and starts before the claim request.
PostgreSQL checks the actual lease expiry before dispatch and settlement. A worker
wall-clock change has no effect on the lease checks. The queue transport checks
that attempts are exact integers before decoding claim and settlement receipts.

SIGTERM and SIGINT cancel outstanding requests, close the existing listener and
stop new claims. The invocation result rejects promptly on owner cancellation.
The poller waits for the active callback and invocation cleanup before claiming
again or completing shutdown. Abandoned leases expire in PostgreSQL. Polling
failures stay within the worker and use fixed outcomes.
No credentials, job bodies or database responses appear in diagnostics.

OpenCharter uses AGPL-3.0-or-later. Polling adds no dependencies and uses the
existing MIT-licensed Node.js, Zod and LangGraph.

## Worker entry point tests

The startup tests run the real Node entry point with a closed environment and
synthetic credentials against isolated loopback listeners. The private polling
test “rejects invalid opt-in configuration before startup” took 5,034 ms and hit
Vitest’s 5-second deadline on [run 52745220245][invalid-startup-run]. The
extraction test “does not read or settle a lease returned for a different
company” took 4,017 ms on the [first attempt of run 52762917769][extraction-startup-run],
and its 4-second assertion window elapsed before the loopback claims arrived.

The startup suite gives each case 15 seconds for startup, assertions and
graceful shutdown. The restart case gets 30 seconds for two complete worker
lifecycles. Positive checks wait for the listener message, the required RPCs,
child exit or connection closure. The interactive queue case observes the
subsequent claim after settlement. Disabled extraction still observes one poll
interval. Cancellation stops pending waits, and teardown terminates leftover
children and closes loopback listeners under a separate 5-second hook deadline.

The bounds are local to the entry point tests. The tests use Node.js and Vitest
from the existing workspace under the project’s AGPL-3.0-or-later licence.

[invalid-startup-run]: https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52745220245/job/163260513812
[extraction-startup-run]: https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52762917769/attempts/1

[Queue](decisions/0021-agent-queue.md) ·
[Invocation guard](agent-invocation-guard.md) ·
[Leased journal](leased-journal.md) ·
[Sweeps](sweep-worker.md) ·
[Decision continuation](decision-continuation.md)
