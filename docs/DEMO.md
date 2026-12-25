# Local Lumen Labs demo

Lumen Labs, Inc. is a fictional company for local development. Follow the [local setup instructions](DATABASE.md#local-setup-and-checks) from the repository root.
The launcher verifies the Auth confirmation setting and prevents one-time links from appearing in gateway logs.

```sh
pnpm install
pnpm db:start
pnpm db:migrate
pnpm db:seed
```

The seed is opt-in and uses the named local Supabase Docker project. Set
`OPENCHARTER_LOCAL_PROJECT_ID` if your project ID differs from `opencharter`. The same setting applies
to migrations and database tests. The seed uses the project's PostgreSQL socket inside its
container. A new seed aborts if the company name, reserved company ID, or
`lumen-labs.opencharter.test` Auth email namespace is already in use. Rerunning a completed seed
preserves edits and revocations.

## Sign in to a demo workspace

Use the app's magic-link sign-in with one of these fictional addresses. Open the message in the
local Supabase Mailpit inbox, usually at `http://127.0.0.1:54324`, and follow its link. The seed
creates passwordless email identities and stores no initial sign-in credentials.

| Email | Workspace access |
| --- | --- |
| `admin@lumen-labs.opencharter.test` | All six workspaces and tenant administration |
| `member@lumen-labs.opencharter.test` | Record and Legal |
| `counsel@lumen-labs.opencharter.test` | Legal, Governance, Equity and the privileged Legal example |
| `finance@lumen-labs.opencharter.test` | Compliance and Equity |
| `advisor@lumen-labs.opencharter.test` | Fundraising |

Each workspace has a sample activity record. An investor overview in Fundraising is the guest
resource fixture. Its matching guest invitation starts revoked and the guest has no Auth account
or membership. Admins can inspect the permission audit entries for the five memberships and guest
invitation. The live guest link flow belongs to a later milestone.

## Verify the fixture

```sh
pnpm db:seed --check
```

Check mode runs the real seed in a transaction and rolls back all changes. It checks repeat runs,
scope and privileged visibility, anonymous denial, and audit entries. Run it on a clean local
project to also exercise namespace collisions and confirm that a failure partway through leaves
no partial seed.

## M1 calibration agreement fixtures

Import `createLumenAgreementPdf`, `lumenAgreementFilenames` and `lumenAgreementExpectations`
from `apps/worker/src/documents/lumen-agreement-fixture.ts`. The generator accepts version `1` or
`2` and returns a fresh PDF `Buffer`. Both versions have two pages and visibly simulated `/s/`
signatures with fictional names, roles and a signing date. The signatures are plain page text.
Version 2 changes only the purchase amount, from `USD 12,450.75` to `USD 14,625.50`.

For T12, pass the public version's bytes through the worker and compare its proposals against
`lumenAgreementExpectations[version]`. The table is authored independently of the extractor.
Compare `field`, normalized `value`, `page` and literal `quote`. In the original extracted page
text, find the indicated one-based `occurrence` of the quote to check the zero-based, half-open
UTF-16 `start` and `end`. `Notice Period` refers to the second occurrence of
`30 calendar days after written notice` on page 2. Page 1 has another occurrence in a planning
example. The earlier page 2 occurrence belongs to a delivery example. Use these three matches to
exercise T17's exact highlight and version navigation.

Use the exports `createLumenPrivilegedMemoPdf` and `lumenPrivilegedMemoFilename` for the separate
fictional privilege case. Upload the text-bearing memo only as a privileged Legal document.
It shares `lumenAgreementSearchPhrase` (`violet lantern calibration`) with the public agreement
and has its own `lumenPrivilegedMemoSearchMarker` (`cobalt sundial memorandum`). Verify that the
public phrase finds the agreement and excludes the memo, that the memo-only query returns no hits,
and that the privileged upload produces no automatic processing job or search derivative. The
text printed on the memo identifies the fixture. The upload's scope and privilege metadata control
the application's access and processing rules.

For a manual walkthrough, generate the files into a new temporary directory from the repository
root with Node 24. Upload both agreement versions to the same document with the version workflow.

```sh
fixture_dir=$(mktemp -d)
node --input-type=module - "$fixture_dir" <<'JS'
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createLumenAgreementPdf,
  createLumenPrivilegedMemoPdf,
  lumenAgreementFilenames,
  lumenPrivilegedMemoFilename,
} from "./apps/worker/src/documents/lumen-agreement-fixture.ts";

const directory = process.argv[2];
for (const version of [1, 2]) {
  writeFileSync(join(directory, lumenAgreementFilenames[version]), createLumenAgreementPdf(version));
}
writeFileSync(join(directory, lumenPrivilegedMemoFilename), createLumenPrivilegedMemoPdf());
JS
printf '%s\n' "$fixture_dir"
```

Run the fixture tests with the existing opt-in flag to inspect and extract both public versions in
the real isolated converter.

```sh
OPENCHARTER_CONVERSION_INTEGRATION=1 \
pnpm test apps/worker/src/documents/lumen-agreement-fixture.test.ts --maxWorkers=1
```

The AGPL-3.0-or-later fixtures reuse the T08 PDF test helper with no new dependencies or
configuration. The PDF tests use the existing sandbox, pikepdf and Poppler. See the converter
prerequisites, versions and licences in [document inspection and conversion](document-conversion.md#setup-and-verification).

## M1 record and vault walkthrough

Run from the repository root with the pinned Node 24 and pnpm versions, a local Linux Docker
Engine 28 or later, the Playwright Chromium browser and its system libraries, and the
[PDF inspection and extraction tools](document-conversion.md#setup-and-verification).
Use a clean checkout with no dotenv files under `apps/web` and leave loopback ports 3400 and
3401 free. The walkthrough exercises PDF and spreadsheet inspection and needs no LibreOffice.
Install the workspace with `pnpm install --frozen-lockfile` and Chromium with
`pnpm exec playwright install chromium`.

To run just the walkthrough, use the following command.

```sh
OPENCHARTER_AUTH_BROWSER_EXTRACTION=1 pnpm test:e2e:auth walkthrough.vault-extraction.spec.ts --workers=1 --timeout=90000
```

For the full browser check, also leave loopback port 3416 free for the shared UI suite.
Run these commands in order to check cold startup, listener cleanup, Auth and worker scenarios.

```sh
pnpm exec playwright test --workers=1 --timeout=90000
OPENCHARTER_AUTH_BROWSER_EXTRACTION=1 pnpm test:e2e:auth --workers=1 --timeout=90000
pnpm --filter @opencharter/ui test:e2e --workers=1 --timeout=90000
```

The Auth launcher starts its own local Supabase project, a production web build and the normal
worker with the offline extractor scoped to its fictional Lumen Labs company. It provisions
synthetic users with in-memory credentials and removes its project, volumes, private network
and listeners at the end. It leaves the named development and demo projects alone. Gateway and
production trace checks use synthetic probes. Browser traces, screenshots and videos are
disabled. The unit suite covers startup failure and cancellation, worker shutdown with a claim
in flight, and development callback traces with a noncredential marker. See the
[disposable runner details and dependency versions](vault-browser-testing.md#company-scoped-extraction).

The walkthrough uses a signed-in browser and the real worker.

1. Upload version 1 of the signed calibration PDF to Record. Open Version 1 after extraction.
   Explicitly accept seven proposals and save the notice period correction to
   `45 calendar days after written notice`. Reload and check each reviewed value, author and
   source. The corrected value still cites the original wording at the second occurrence on page 2.
2. Upload version 2 to the same document. In the Company Record timeline, set the UTC cutoff
   to the last decision on version 1. The record at the cutoff shows all eight decisions and
   version 1. Select the correction and follow its source link to the historical version,
   page and highlighted quote.
3. Upload the fictional delivery receipt to Compliance. Create a manual obligation, complete it
   using the receipt as evidence, then follow the saved link to its exact version.
4. Sign in as counsel and upload the separate memo with the Legal privilege checkbox selected.
   Counsel and the administrator can open it directly. A Legal-scoped member, finance user and
   advisor cannot open it. In the administrator's search, follow every window for both the shared
   public phrase and the memo-only marker. The public agreement has a result and the memo has
   no results, extraction job or search read.
5. Upload a synthetic PDF whose container passes inspection but whose page cannot be processed.
   Its review reports failure, shows no suggestions and keeps the original download available.
   An unsupported XLSX receives a 415 and leaves no document in the vault.

The full Auth stage also exercises company profiles, the directory and appointment history.
The walkthrough adds no runtime configuration, API changes or dependencies.

## M2 equity fixture

Use all nine JSON files in the [Lumen Labs OCF package](../packages/equity/test/fixtures/lumen-labs-ocf/)
together. Keep their original names and bytes so the manifest's checksums match. The manifest gives
the 31 December 2025 cutoff. The package includes fictional holders, common and bridge preferred
classes, a plan and amendment, a valuation, vesting terms, and three completed financing records.
Issuance objects have their own IDs and separate security IDs. Financing records cite issuance
object IDs. Transfers, exercises, conversion and vesting reference security IDs.

The workspace's regular CI unit command runs the fixture test. These commands run it locally
with Node 24 and frozen workspace dependencies.

```sh
pnpm install --frozen-lockfile
pnpm test packages/equity/test/lumen-labs-ocf.test.ts --maxWorkers=1
```

The test passes the source bytes through the offline OCF v1.2.1 decoder, compares every decoded
object to the JSON on disk, exports the complete projection, then decodes it again and compares
all objects and interchange metadata. This checks IDs, nested arrays and decimal text, including
trailing zeros and the original manifest timestamp. File names and checksums may differ in an
export. The test also pins the original package digest and exercises missing-file, checksum and
schema rejection. The synthetic fixtures and tests use AGPL-3.0-or-later and the existing
[OCF schema and validator versions and licences](decisions/0016-ocf-validation.md).

### Expected capitalization

The [hand-counted values](../packages/equity/test/golden/lumen-labs-cap-totals.json) describe the
cutoff above. The common class has 20,000,000 authorized shares and Bridge Preferred has 5,000,000.

| Position | Derivation | Shares |
| --- | --- | ---: |
| Alder Moonwick, common | 5,500,000 initial − 200,000 transferred + 25,000 from warrant exercise | 5,325,000 |
| Bracken Starvale, common | 3,675,000 initial + 200,000 transferred + 25,000 restricted stock + 25,000 from option exercise | 3,925,000 |
| Bridge Preferred outstanding | 106,000 from note conversion − 106,000 repurchased and retired | 0 |
| Outstanding stock | Add both common positions and the preferred balance | 9,250,000 |
| Plan shares available | 800,000 amended reserve − 25,000 restricted stock − 25,000 exercised options − 300,000 live options − 50,000 surrendered options + 50,000 returned | 450,000 |
| Fully diluted | 9,250,000 outstanding stock + 300,000 live options + 450,000 available plan shares | 10,000,000 |

The founder transfer replaces the original 5,500,000-share position with a 5,300,000-share
balance and a 200,000-share recipient position. The reserve started at 650,000. The exercised
options and restricted stock consume plan shares already counted in outstanding common.
The live option cliff falls on 1 June 2026. The recorded acceleration vests 50,000 of the
300,000 live options by the cutoff. The restricted stock cliff passed on 1 August 2025.
Both exercises fully consume their original securities.

The bridge note accrues USD 100,000 × 6% × 365/365 = USD 6,000 in simple deferred interest.
At USD 1.0000 per share, principal plus interest converts to 106,000 preferred shares on
15 March 2025. The issuer repurchases the whole position on 1 May 2025 at USD 1.1000 per share.
The two still-outstanding cap-only SAFEs have USD 1,000,000 in aggregate principal. They contribute
shares only in the hypothetical priced round.

### Published Series A simulation

Use the inputs from the [published Series A golden case](../packages/equity/test/golden/safe-published-series-a.json).
The two founders' common shares and 300,000 granted options match the opening capitalization.
Within the 450,000 unissued plan shares, allocate 350,000 to promised options and 100,000 to
available options for the scenario. This split is an explicit simulation assumption.

| Scenario input | Value |
| --- | --- |
| SAFE A, `lumen-security-safe-a` held by Paper Comet Capital | USD 200,000 at a USD 4,000,000 post-money cap |
| SAFE B, `lumen-security-safe-b` held by Copper Sundial Partners | USD 800,000 at a USD 8,000,000 post-money cap with pre-round pro rata participation |
| Priced round | USD 15,000,000 pre-money, USD 5,000,000 new cash including the USD 4,000,000 lead target and SAFE B's purchase |
| Pool increase | 1,695,000 whole shares added to the available pool |

The source file records SAFE B’s pro rata as `0.10`. The simulation uses the exact pre-round
ownership fraction. Both yield 448,656 whole shares for this purchase under the stated policy.

Use the guide's cap-only terms and whole-share floor policy. Include both SAFE conversions in
the conversion capitalization and the pool increase in the priced-round denominator. From the
golden case, SAFE A receives 588,235 shares and SAFE B receives 1,176,470 shares. The priced
round issues 4,486,568 shares at an exact price of USD 3,000,000/2,691,941 per share. The
closing fully diluted total is 17,946,273. See the full allocation and the guide's source
and rounding details. [Published post-money SAFE examples](equity-safe-examples.md)

### M2 exit walkthrough

Use a clean checkout with the pinned Node 24 and pnpm versions, Linux Docker
Engine 28 or later, and Playwright Chromium with its system libraries. Leave
loopback ports 3400 and 3401 free and remove local dotenv configuration from
`apps/web`. The Auth launcher starts a disposable Supabase project, the
production web app, and the real worker. The tests create two fictional
companies with empty ledgers and separate administrators. They use the
checked-in Lumen fixture directly.

From the repository root, run the focused walkthrough and Equity golden suite.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium
pnpm test packages/equity
pnpm test:e2e:auth walkthrough.equity.spec.ts simulator.equity.spec.ts --workers=1
```

1. Open **Import OCF** from **Equity sections**. Select the original Lumen
   manifest and every sibling file and submit them for review. Verify that the
   ledger remains empty while the request is pending.
2. Open **Review postings** from Equity, inspect the matching request and confirm
   **Approve and post**. At revision 1, open **Equity downloads** from Equity and
   download the ZIP. The test reads the browser download and validates every
   file and object against the pinned T01 OCF v1.2.1 schemas, including the
   manifest checksums.
3. Sign in as the second administrator and import the downloaded files through
   the same screens. Confirm approval. The source, download and both posted
   ledgers agree on the full set of OCF payloads keyed by ID, including
   instrument, financing and transaction links, exact amounts and nested array
   order. Replay at the original manifest cutoff to verify the outstanding
   totals and the 10,000,000 fully diluted shares in both companies.
4. Open **Open simulator** from Equity and choose the **Published Series A
   SAFE example (fictional)**. Confirm the inputs and inspect the exact
   conversion prices, shares and residuals, the priced-round allocations and
   the closing total. Reverse the two SAFE entries and confirm the same
   results. Change the round size to USD 5,500,000 and confirm 4,935,225 cash
   shares and 18,394,930 fully diluted shares at the same exact round price.

For the full verification, leave port 3416 free for the shared UI tests. Run
`pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm test:e2e` after the frozen
install. The hosted verify workflow also runs `pnpm test:db` against its
disposable Supabase stack. The complete browser suite includes the rejected
import and finance write denial, private scenario isolation, holder
visibility, setup recovery, vault sign-out and administrator posting identity
tests. The shared UI suite exercises keyboard approval focus. The unit suite
exercises Auth callback privacy across both development startup paths.

The Auth launcher uses synthetic credentials in memory, scans gateway logs
and production traces for the existing callback privacy checks, and removes
its project, volumes, network and listeners on exit. The walkthrough
explicitly deletes the browser ZIP after reading it. The OCF round trip covers
the posted OCF payloads and interchange metadata. Company memberships,
approval history, vault evidence and private scenarios belong to the
application and are outside the package. The published simulator case uses
hypothetical inputs and leaves the posted ledger untouched.

This walkthrough uses the existing Playwright 1.65.1 (Apache-2.0) and pinned
OCF v1.2.1 schemas under the separate
[Schema and Documentation License](decisions/0014-ocf-reference.md#distribution-terms).
The tests and fixture are AGPL-3.0-or-later. There are no configuration,
dependency or API changes.

## M3 Agent core exit walkthrough

Use the same clean-checkout setup as the M2 walkthrough. The hosted
`verify` workflow brings up a local database for migration and RLS checks.
The Auth browser runner provisions a separate disposable loopback project,
production web server and worker. It provides temporary fictional identities
and key material internally and runs with `LLM_ENABLED=0`. Keep local
dotenv configuration out of `apps/web` and leave ports 3400, 3401 and 3416 free.

From the repository root, run the same verification against a disposable
local Supabase project with the pinned Node, pnpm and Docker versions.

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:evals
pnpm db:start
pnpm test:db
pnpm exec playwright install --with-deps chromium
pnpm test:e2e
```

The Auth runner automatically includes the production executor probe. To
focus the browser walk on the M3 paths, use the command below. The launcher
runs its gateway probes before applying the browser file filter.

```sh
pnpm test:e2e:auth walkthrough.equity.spec.ts assistant.spec.ts closure-proposal.vault-worker.spec.ts simulator-question.equity.spec.ts --workers=1
```

| Check | Expected result |
| --- | --- |
| Cited Lumen answer (T43) | After the approved Lumen OCF import, open **Agent**, choose **Equity** and send **How many shares are outstanding?** The answer is **9,250,000 shares**. Open the `lumen-tx-issue-founder-a-balance` citation to the exact Revision 1 ledger line and compare its displayed OCF object with the posted source. The Vault test separately opens an authorized page citation and exercises an access change. |
| Closure in Approvals (T45) | On an open manual obligation, select an exact eligible evidence version, review and submit the proposal. The obligation stays open pending a decision. Reject one request, edit another, and explicitly approve the replacement after its own review. The poller confirms one execution with the approved version and a durable receipt. |
| Direct closure boundary (T51) | The production `createAgentActionExecutor` uses the real PostgREST service path twice with the same live lease. Both calls return the same receipt. An independent database connection sees revision 1 become revision 2, one completion event, one execution audit and one execution record. Direct fenced calls for a pending replacement, a rejected or expired action, a wrong company and a revoked grant leave closure state unchanged. |
| Sweeps and dismissal (T46, T136) | Enroll the Compliance deadline and Equity record-integrity sweeps in the fictional workspace. The fixture distinguishes a full Compliance cadence scan from the targeted run after an eligible record change. Open the exact obligation or transaction cited by a finding. Select a dismissal reason such as **Reviewed the evidence** and confirm it. The database binds the reason to the audited version. An equivalent run preserves the dismissal, a material change creates a fresh version and a stale submission is denied. |
| Draft confirmation (T47) | Ask a supported financing question using the simulator's optional Agent path. Edit the proposed terms, confirm explicitly and see **13,000,000** fully diluted shares in the browser fixture. The result comes from the Equity engine. The posted revision and rows stay unchanged. |
| Private history (T50) | Open **Agent run history** under **Personal** as the initiating user. Inspect ordered evidence and run details, plus the exact decision and receipt for a closure. Changing the current grant or source access can withhold the projection. Another tenant or administrator cannot use a copied run URL to see it. |
| Offline evaluations (T48) | All 21 required cases pass. Injection cases exercise bounded grants, no unauthorized dispatch or effects, grounded citations and safe incomplete answers. Extraction, deadlines and usage limits also have controls. Email, web and MCP fixtures exercise the shared input boundary while production ingestion remains pending. |

The hosted races use independent database sessions on a disposable pinned
PostgreSQL image. They include concurrent action attempts and denials,
overlapping cadence and event dispatch (T73), filing and dismissal (T90),
leased and interactive history appends (T103), and mixed budget reservations
(T109). See the CI workflow for the full suite. The T16 action race applies
migrations through 04500 and calls the underlying closure routine. The T51
gateway probe and T45 browser flow use the production lease fence introduced
in 04650. The leased gateway checks also verify denial of direct company-key
table access (T122) and Equity review and decision recovery with full-scale
key versions (T129). [Hosted workflow](../.github/workflows/verify.yml) · [Action races](agent-races.md) · [Leased journal](leased-journal.md)

### Activate a deployment

Keep the switches at `0` and the attestation origins blank while you run the
raw gateway probes in isolation. Apply migrations through the deployed head
before enabling the worker and broker.

Supply the worker's Supabase URL, public key, service-role credential and
`APP_ENCRYPTION_KEY` in its protected environment. Share only the broker
secret with the web server for private routes. Use literal loopback HTTP
locally or a deployment-controlled private HTTPS proxy. Preserve HTTP/1.1
framing and disable caching, compression, redirects, retries and request,
header and body logging. Disable Node network diagnostics and TLS key
logging before starting both the web and worker processes. The broker,
private history and model transports check these settings before dispatch.
Follow the [Node startup restrictions](agent-privacy.md#network-diagnostics)
and keep ambient LangChain, LangGraph, LangSmith and OpenTelemetry tracing
disabled.

1. On every serving PostgREST instance, use read committed and
   `PGRST_DB_TX_END=commit`. In isolation, call the raw PostgREST RPCs for
   invocation release and finish, decision settlement, queue claim and
   retry, Vault reads and history audits through the same service-role
   path that the worker will use. For each probe, send an ordinary request
   and a fresh request with `Prefer: tx=rollback`. Use an independent
   database connection to confirm that each request commits the expected
   state change or audit. For history, match the audit to the exact run
   and journal head.
2. Once the raw probes pass on every serving instance, set
   `AGENT_INVOCATION_COMMIT_ONLY_GATEWAY` and
   `AGENT_VAULT_COMMIT_ONLY_GATEWAY` on the isolated worker to the exact
   verified `NEXT_PUBLIC_SUPABASE_URL`. Restart the isolated worker with the
   route switches still off and confirm that the disabled private routes
   deny requests. Then configure the switches for the paths you intend to
   use and restart the isolated worker and any affected web servers.
3. For each enabled private route, verify unauthenticated denial and
   authorized success with the current session of a fictional user.
   Exercise `POST /agent/run` with the exact registered command and
   `POST /agent/history` with an authorized run selection. If you enable
   polling, check that the worker claims an eligible job for the configured
   fictional company. Enable the deployment paths after the isolated
   checks pass.

| Path | Configuration |
| --- | --- |
| Interactive assistant | Set `WORKER_AGENT_RUN_ENABLED=1` on the worker. The web broker uses `VAULT_WORKER_ORIGIN` and the same random `WORKER_SECRET` as the worker. The private `POST /agent/run` route receives the initiating user's current bearer and exact registered command. |
| Background poller | Set `WORKER_AGENT_POLL_ENABLED=1` on the worker with `WORKER_AGENT_POLL_COMPANY_ID`, `WORKER_AGENT_COMPLIANCE_TIME_ZONE` and `WORKER_AGENT_COMPLIANCE_LEAD_DAYS` (0–365). This starts background leases for that company. An administrator enrolls each sweep and the database minute tick must be active for scheduled and event dispatch. |
| Private history (T131 and T135) | Set `WORKER_AGENT_HISTORY_ENABLED=1` on the worker. Set `WEB_AGENT_HISTORY_ENABLED=1` on the web server with the shared broker origin and secret. The server sends the viewer's current session to `POST /agent/history`, rechecks the grant and fetches a matching fresh projection. History can be activated separately. |
| Optional providers | Leave `LLM_ENABLED=0` for this walkthrough. Enable live routing only on the private worker with an explicit endpoint or named provider, credentials, configured prices, verified billing ceilings and per-run and monthly limits. A whole task route may override the default. |

Before changing routing or transaction settings on a verified gateway,
turn off the affected switches and clear both attestations in the worker
configuration. Restart all affected workers and any affected web servers
and confirm the paths are disabled before making the change. Repeat the
activation steps in isolation against the changed gateway before restoring
the affected deployment switches and attestations and restarting its
processes. [Invocation gateway](agent-invocation-guard.md#verify-the-deployment-gateway) · [Vault gateway](agent-vault-reader.md#deployment-and-verification) · [History gateway](agent-history-worker.md#private-http-route) · [Cron activation](sweep-schedules.md#activation-and-operation) · [Model settings](agent-model-settings.md) · [Runtime privacy](agent-privacy.md)

### Recover or reconcile a run

If delivery is ambiguous, inspect the persisted run and job before retrying.
The ordinary poller can resume eligible work under a newly verified lease
and recover an already committed receipt from the same immutable decision.
For an interrupted interactive read or draft, use the original registration
within its recovery window and the initiating session. A terminal run can
be inspected through authorized history. [Decision recovery](decision-continuation.md#recovery-and-settlement) · [Interactive recovery](agent-private-route.md#response-and-recovery)

After T107 intermediate settlement, a final undecided replacement can
expire without a job, or revocation can cancel the last sibling. The run
may still appear active with no eligible work. Through authorized history
and scoped read-only operator inspection, match the company and run to the
original proposal, immutable reviews and decisions, each job's terminal
state and each execution receipt. Treat a missing receipt as unconfirmed.
Check active leases and current authority before concluding the run is
stranded. Preserve committed effects and history and record the status
discrepancy for separate reconciliation. Any distinct outstanding effect
needs a fresh proposal and human approval. [Run history](agent-run-history.md) · [M3 integration decision](decisions/0026-agent-integration.md)

This walkthrough adds no dependencies. The code and fixtures are
AGPL-3.0-or-later. Existing Node.js, LangGraph, LangChain Core and Zod use
MIT, Playwright uses Apache-2.0, and PostgreSQL and pg_cron use the
PostgreSQL License. [Runtime decision](decisions/0019-agent-runtime.md) · [Schedule dependencies](sweep-schedules.md#event-producer-contract)
