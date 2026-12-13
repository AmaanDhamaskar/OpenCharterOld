# Worker extraction polling

`apps/worker/src/documents/extraction-worker.ts` exports the internal entry
point `runDocumentExtraction({ rpc, companyKeys, signal })`. T65 owns calling
it once after worker readiness. Create one client with
`createExtractionRpc(configuredCompanyId)` using the company UUID from trusted
worker configuration. If the factory returns `null`, leave extraction stopped.
Supply the worker's company-key unwrapper and its shutdown signal. On shutdown,
abort that signal and await the loop.

```ts
const extractionDone = runDocumentExtraction({
  rpc,
  companyKeys,
  signal: shutdown.signal,
});
```

The `ExtractionProcessor` receives `{ claim, receipt, signal }`. The frozen
claim comes directly from the configured client. The same client retrieves the
audited original and verifies the receipt's shape, source IDs and uploader.
T12 checks the claim identity, opens the original with its authenticated context
and verifies its byte length and SHA-256 digest before isolated T08 conversion.
It runs T04's offline label extractor on readable pages and uses T50 to validate
the ordered pages, proposals and exact citations. Scans retain their numbered
blank pages and have zero proposals. The processor seals text, suggestions and
any Office PDF separately under their respective purposes. It returns the six
completion fields with a `null` PDF envelope for an original PDF. [Source and
publication contract](extraction-jobs.md) · [Original integrity checks](vault-download.md)

The processor reports `invalid_source` for identity, authenticity, integrity
or format mismatches and for invalid, unsafe or oversized content. It reports
`unsupported_format` for unsupported media or converter rejection as
unsupported, `conversion_failed` when conversion fails to run or yields an
inconsistent derivative set, and `processing_failed` for key unwrap,
validation and sealing failures. The poller emits no diagnostics and discards
processor outcomes after abort. The processor clears its owned plaintext
buffers and unwrapped company key before returning.

M3 can connect a provider adapter through `proposeTermsWithModel` at the
proposal step after conversion and before T50 validation. The adapter receives
bounded immutable pages marked as untrusted and the allowed field set. It can
return suggestions and citations only. Identity, authority and all writes stay
in the application, and a person decides any proposed term. [Term proposal
interface](document-term-proposals.md)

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

This entry point uses the existing Node.js 24 runtime, T42 client with
Zod 4.6.7 (MIT), T02 signing helpers and the T08 Linux conversion runtime.
It adds no environment variable, package or licence. [Converter runtime](document-conversion.md)
