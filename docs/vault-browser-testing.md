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

## Company-scoped extraction

```sh
OPENCHARTER_AUTH_BROWSER_EXTRACTION=1 pnpm test:e2e:auth --workers=1 --timeout=90000
```

This option includes the worker-backed tests and adds `*.vault-extraction.spec.ts`. Supply
`lumen.vault-extraction.spec.ts` to run just the extraction lifecycle. Install the [PDF text
extraction prerequisites](document-conversion.md#setup-and-verification) before enabling the
option. The launcher first exercises PDF conversion in the real sandbox with a fictional PDF.
LibreOffice is optional for PDF. The ordinary worker option exercises PDF inspection and leaves
background processing disabled.

After gateway and Auth preflight, the launcher creates one fictional Lumen Labs company in the
owned disposable database. It configures `WORKER_EXTRACTION_COMPANY_ID` for that company when
starting the dedicated worker. The worker uses its built-in offline extractor. The Playwright
setting contains the company UUID and the existing public project settings. The worker's
service credential and master key stay in server-side memory and are passed only to the worker.
Fixture users are synthetic, have verified addresses under `example.test` and receive random
passwords in memory through the same fixture as the ordinary Auth tests.

Review, search and walkthrough specs can import `test`, `uploadLumenAgreement` and
`uploadLumenPrivilegedMemo` from `apps/web/e2e/extraction.fixture.ts`. Use `createUser` with
`extraction.companyId` and the role and scopes under test. The upload helpers call the real
worker with that user's disposable session and return company, document and exact version UUIDs
from a verified receipt. To append the second agreement edition, supply edition `2` and the
first upload's receipt. Use `extraction.waitForExtraction(receipt)` for bounded polling of job
metadata before opening the interactive path. Polling leaves the content audit trail available
for assertions on the interaction. See the [Lumen agreement fixture](DEMO.md#m1-calibration-agreement-fixtures)
for the source expectations and search phrases.

The extraction lifecycle checks that the exact appended version produces two pages and eight
proposals, with one completion event. It verifies the authorized worker review and its audit
entries, a foreign company denial, an unclaimed job in that company, and a saved privileged
version with no job, derivative or review audit.

`review.vault-extraction.spec.ts` exercises keyboard review on the signed two-page agreement.
It checks each accepted value against the fixture's exact UTF-16 source, including the second
occurrence of the repeated notice phrase, and verifies the citation's visible label in its
accessible name. The suite checks explicit confirmation, cancellation and focus recovery after
validation errors and stale or denied decisions. It checks that a stale head updates both the
version badge and review controls. Refresh keeps keyboard focus while loading. Successful page
navigation keeps focus on the page control, and a failed navigation or citation read moves focus
to the error when its control disappears. A delayed citation read highlights the verified span
while preserving focus on the page search when the user tabs there. Two tabs for the same reviewer
verify that a stale submission reports a conflict and displays the earlier decision's provenance. A lost
acknowledgement recovers through one review read. The suite also checks provenance after reload,
exact page and recorded decision links, and unauthenticated, foreign-company and privileged
navigation. The polling case holds the sixth automatic read and checks that the live status prompts
for manual refresh only after that read settles. Assertions use the isolated fixture database and
audit events.

`walkthrough.vault-extraction.spec.ts` uploads the signed agreement through the browser and
follows recorded decisions, the point-in-time record and closing evidence to their exact
versions. It also checks Legal privilege across roles and real search windows, failed PDF
extraction and XLSX rejection. See the [M1 walkthrough](DEMO.md#m1-record-and-vault-walkthrough)
for the commands and expected results.

This option reuses the workspace's Node 24, Playwright 1.65.1 (Apache-2.0), Next.js 16.4.6 (MIT)
and Supabase CLI 3.5.0 (MIT), plus the web workspace's Zod 4.6.7 (MIT). See the system parser and
sandbox versions and licences in the [existing prerequisites](converter-sandbox.md#runtime-prerequisites).
