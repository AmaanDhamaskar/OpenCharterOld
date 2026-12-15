# Preparing an OCF download

From the protected T31 download operation, pass the chosen T80 selection and
`format: "ocf"` to `withAuthorizedEquityExport`. Inside its preparation
callback, pass the bound snapshot, selection and receipt, the callback's
activity, and explicit `as_of` and `generated_at` strings to
`prepareOcfDownload(authorized, activity, dates)`. Await the authorization
operation before releasing headers or bytes. T76 records the authorization
audit and, after preparation, confirms the original session, exact grant and
ledger revision. T31 should deliver a non-cacheable ZIP attachment immediately
upon success for the explicit request. The audit records authorization.
[Authorization and confirmation](equity-download-client.md)

The preparer compares the receipt with the bound company, revision, format and
grant. A first import uses the original manifest dates and comments. Native
ledgers use the supplied civil date and timestamp. After a native append to an
import, supply a whole-second UTC timestamp such as `2026-12-02T08:00:00Z`.
The preparer uses the new dates and preserves the original comments, including
their absence or an empty list. A missing issuer or an invalid package yields
a fixed Equity error. The existing T76 deadline and cancellation checks run
around encoding and during archive assembly.
[Posting capacity](equity-capacity.md#retained-import-comments)

T13 encodes collections in its fixed order, preserving ledger order within each
collection. It revalidates the generated file set through T12. The ZIP stores
those files in T13 order with the manifest first.
It keeps their names and bytes exactly, including compact names when T13 uses
them. Each entry has a flat ASCII name, exact compressed and uncompressed sizes,
and a ZIP CRC-32 checksum. Filenames reject device names and case-insensitive
collisions. ZIP timestamps are fixed at midnight on 1980-01-01. OCF dates live
in the manifest. With at most 64 files, 128 characters per name, 8 MiB per file
and 16 MiB of contents, ZIP framing adds at most 21,270 bytes.
[OCF package encoding and limits](ocf-packages.md#encoding)

Assembly uses the existing Node.js 24 runtime and its `node:buffer` and
`node:zlib` APIs, along with the existing server-only guard and OCF dependencies.
It requires no configuration or new dependency. Application code is
AGPL-3.0-or-later. The OCF v1.2.1 schemas retain their separate licence.
[Runtime API](https://nodejs.org/docs/latest-v24.x/api/zlib.html#zlibcrc32datavalue)
· [OCF schema provenance and licence](decisions/0014-ocf-reference.md)
