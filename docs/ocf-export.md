# Equity downloads

Open **Equity downloads** at `/equity/download` and select the format for the
displayed ledger revision. Admins and members, counsel and finance with the
Equity scope can request a company-wide download. The page shows the exact
posted head of the current company. An empty ledger offers no download.
A changed revision or grant requires opening the page again.

| Download | Scope |
| --- | --- |
| `equity-ocf.zip` | Complete posted OCF v1.2.1 ledger, including exact amounts, document references and all transactions in the revision. The archive contains the validated OCF files with their original encoder names and bytes. Referenced documents stay in the vault or their recorded external location. |
| `equity.csv` | Outstanding shares as of the UTC day of authorization, grouped by stock class and stakeholder. The table includes both IDs and display names, with the ledger revision and date on each row. An empty class has a zero balance and a blank stakeholder. A revision without visible classes yields a date and revision row with empty holding fields. |

Use the OCF package for re-import or to preserve all recorded terms and decimal
spellings and full names. In the CSV, a display name longer than 64 Unicode
code points is shortened to its first 63 code points followed by an
ellipsis. The report keeps each holding, its full stock class and stakeholder
IDs, and its exact outstanding-share string from the
[cap table engine](cap-table.md#views). The
[spreadsheet-safe T13 serializer](ocf-packages.md#csv-export) encodes large
projections in bounded batches, assembled into one CSV with a single header.

After parsing the CSV, remove the first three characters (`id:`) from each
nonempty **Stock class ID** and **Stakeholder ID** field to recover the exact
OCF identifier. For example, `id:+example` decodes to `+example` and
`id:'+example` decodes to `'+example`. Blank ID fields indicate absence.
The prefix keeps identifiers as text when opening the report in a spreadsheet.

The report contains native share units per class. The report excludes fully diluted positions,
other securities, and future-dated changes beyond its cutoff. Spreadsheet
applications can reinterpret numeric text. An invalid or incomplete read,
calculation or package yields a fixed error and no attachment.

The archive preserves the first import's original manifest dates and
comments. For a native or appended revision it uses the authorization's UTC
date and timestamp, truncated to a whole second, and retains any original
import comments. The archive still contains all objects in the checked
revision, including future-dated records. [Archive preparation](ocf-download-archive.md)

## Request contract

The explicit browser action sends a bodyless same-origin POST to
`/api/equity/download` with `X-Equity-Format` (`ocf` or `csv`),
`X-Equity-Revision` (the displayed decimal bigint string), and
`X-Equity-Selection` (the page's lowercase SHA-256 digest of the selected
company, actor, exact grant and revision). The digest compares the page and
fresh server selection. Authority comes from the verified session and RLS,
and the full selection stays on the server. The endpoint rejects query
parameters, prefetch requests and origins other than the configured app
origin.

The server reselects the current ledger, compares the request and calls
`withAuthorizedEquityExport` with the verified selection. T76 records the
authorization and validates the receipt. The server assembles the complete
response within the callback and T76 rechecks the same session, workspace,
grant and revision before returning it. The audit records authorization
and may exist if preparation, final confirmation or delivery fails.
[Authorization and confirmation](equity-download-client.md)

A successful response has `Content-Disposition: attachment`, an exact
`X-Equity-Revision` and `Cache-Control: private, no-store, no-transform`.
The client checks the revision, filename and media type before starting
the browser download, then announces its status. Failures return fixed
codes without attachment bytes, grant data, ledger contents, or upstream
diagnostics. There is no automated retry.

Deployment reuses `APP_URL`, the existing Supabase settings and T53's
normal Data API commit mode. There are no migration, configuration or
dependency changes. The server entry `@opencharter/equity/server` now
re-exports the existing `encodeEquityCsv` function. The path uses Node.js
24 (MIT), Next.js 16.4.6 (MIT), React 19.3.1 (MIT), Zod 4.6.7 (MIT),
`server-only` 0.0.1 (MIT) and Ajv 8.20.0 (MIT). Application code
remains AGPL-3.0-or-later. The OCF v1.2.1 schemas retain their
[separate licence](decisions/0014-ocf-reference.md#distribution-terms).
