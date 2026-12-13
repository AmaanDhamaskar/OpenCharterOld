# Disposable vault browser tests

Run the worker-backed smoke test from a local checkout with Linux Docker Engine 28 or later,
Chromium and the [document inspection prerequisites](document-conversion.md#setup-and-verification).
Use a checkout whose `apps/web` directory has no dotenv files for Next.js production.

```sh
OPENCHARTER_AUTH_BROWSER_WORKER=1 pnpm test:e2e:auth authenticated.vault-worker.spec.ts --workers=1 --timeout=90000
```

The standard health, authenticated and UI browser stages continue to run on hosts without a
document converter. The health stage launches the web app with an explicit process environment
allowlist and fixed loopback settings. The worker option adds tests named `*.vault-worker.spec.ts`
to the authenticated configuration. All authenticated modes run against a production web build to
keep callback queries out of the Next.js development trace. Existing commands with
`OPENCHARTER_AUTH_BROWSER_PRODUCTION=1` continue
to work. Allow up to eight minutes for the web build.
For suites that exercise Office conversion, set `OPENCHARTER_AUTH_BROWSER_OFFICE_ROOT` to the
absolute path of a trusted local installation under `/opt/` or `/usr/lib/` with `program/soffice`.
The PDF smoke test works with the Office setting unset.

The launcher reserves loopback ports 3400 (web) and 3401 (worker), checks the real document
sandbox with a synthetic PDF and creates a new Supabase project on separate loopback ports. It
verifies email confirmation and disables gateway logging before starting the applications.
Only the worker process receives the project's service credential and freshly generated 32-byte
master key. The web process receives the worker's private loopback origin and the disposable
project's public settings. The worker is started directly from its normal entry point. The
authenticated launcher uses an allowlist for process settings and discards application output.
It sends a synthetic callback request and checks the Next.js trace files for the query marker after
shutdown. Docker and Supabase setup commands have deadlines and stop on cancellation. The launcher
stops the subprocesses and removes its project, mailbox and owned network with separate deadlines.
Allow up to two minutes for Supabase to stop its containers and remove its volumes.
Playwright traces, screenshots, videos and browser downloads are disabled for worker-backed tests.

The probe uses a fictional account and one synthetic PDF. It checks that the worker rejects an
unauthenticated request and an authenticated request for another company, then accepts a scoped
upload through Auth, inspection and encryption. A separately signed-in browser session uses the
same-origin download route, checks the returned bytes in memory and verifies the exact download
audit event in the disposable database. The interactive upload scenarios in
`upload.vault-worker.spec.ts` cover keyboard and file validation, retries after a lost receipt or
browser cancellation, version history and stale appends, and Legal scope and privilege with
separate fictional counsel and member sessions. Run these scenarios by supplying the file name
to the same command above.

The local probe passed with worker statuses 401 and 403 for the denials and 200 for the upload.
The browser download returned 200, matched the input bytes and recorded one matching audit event.

T12 can seed a fictional company after the disposable project is ready, then extend
`serverEnvironments` with test configuration for its per-company processor, including that
company's ID and an explicit offline model fixture. Keep the processor within the worker's process
lifetime and expose the fixture company ID through `authBrowserSettings` for tests. T17 can add a
`*.vault-worker.spec.ts`
test that creates a user with access to that company, uploads a synthetic source version, waits
for its company-scoped job and exercises the resulting review. Use the normal authorization and
result contracts when checking readiness and outcomes. Keep test session data in memory and use
the sandbox and disposable vault's encrypted storage for document and derivative processing.

This option reuses the workspace's Node 24, Playwright 1.65.1 (Apache-2.0), Next.js 16.4.6 (MIT)
and Supabase CLI 3.5.0 (MIT). System parser and sandbox versions and licences are documented with
their [existing prerequisites](converter-sandbox.md#runtime-prerequisites).
