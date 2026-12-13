# Worker extraction polling

During worker startup, T12 creates one client with
`createExtractionRpc(configuredCompanyId)` using the company UUID from trusted
worker configuration. If the factory returns `null`, leave extraction stopped.
Start one polling loop with that client, the T12 processor and the worker
shutdown signal. Abort that signal as shutdown begins and await the loop as
part of shutdown. The loop and processor are internal worker code.

```ts
const extractionDone = runExtractionPolling(rpc, processExtraction, shutdown.signal);
// The worker's shutdown path calls shutdown.abort() and awaits extractionDone.
```

The `ExtractionProcessor` receives `{ claim, receipt, signal }`. The frozen
claim comes directly from the configured client. The same client retrieves the
audited original and verifies the receipt's shape, source IDs and uploader.
T12 authenticates and opens the original with the original encryption purpose
and verifies its byte length and digest before conversion. Validate the
derivatives and seal them inside the processor. Return
`{ ok: true, publication }` with the six completion fields. For a classified
error, return `{ ok: false, code }` with `invalid_source`,
`unsupported_format`, `conversion_failed` or `processing_failed`. A rejected
processor promise becomes `processing_failed` while the attempt is current.
The poller emits no diagnostics. Follow the [source and publication
contract](extraction-jobs.md) and the [original integrity checks](vault-download.md).

Pass the supplied signal through conversion and other cancellable work. Check
it before using source data after an await and release in-memory plaintext,
keys and subprocess resources before settling the processor promise. The loop
aborts the signal at shutdown or at its job deadline and drains that promise
before continuing. A processor that ignores abort delays both shutdown and the
next poll until its promise settles. Its result is discarded when it settles.

The loop waits one second after each poll and any associated work, including
empty polls and claim errors. A claim's deadline reserves one second before
the returned expiry and caps the budget at 119 elapsed seconds from the start
of the claim request. The T42 client also bounds individual RPCs to ten seconds.
The loop passes a deadline check to `readOriginal`, `fail` and `complete`.
The transport invokes it after validation and JSON serialization, immediately
before dispatch, to check both clocks. These operations can retry serialization
and unavailable responses up to three total calls, with 250 milliseconds
between calls and only within the current attempt's budget. If source retrieval
exhausts only transient retries, the loop reports `processing_failed` while
the lease remains current. Loss of source authority or an attempt fence ends
local work on that claim. SQL rechecks both conditions during settlement.

Completion retries reuse one frozen snapshot of the encrypted publication,
including the original nonces. If completion remains unconfirmed, the loop
lets the database retain a committed result or recover an unfinished job
through lease expiry. A lost claim response or interrupted attempt likewise
recovers through the durable queue. The loop keeps no claim or result state
across restarts.

This module adds no environment variable, package or licence. It uses the
existing Node.js 24 runtime and the T42 client, which validates RPC boundaries
with Zod 4.6.7 (MIT).
