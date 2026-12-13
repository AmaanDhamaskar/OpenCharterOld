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

For T23, import the fixture from the Node-based Playwright spec and pass the bytes to the file
input there.

```ts
await page.getByLabel("Choose file").setInputFiles({
  name: lumenAgreementFilenames[1],
  mimeType: "application/pdf",
  buffer: createLumenAgreementPdf(1),
});
```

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
