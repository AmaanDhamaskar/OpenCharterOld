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
