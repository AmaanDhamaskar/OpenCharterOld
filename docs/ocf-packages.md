# Decoding an OCF file package

The internal Node.js entry `packages/equity/src/ocf/package-input.ts` exports
`decodeOcfPackage(files)`. Supply a dense array of `{ name, bytes }` records. Names and byte views
must be own data properties. Byte views may be `Uint8Array`s or Node.js `Buffer`s backed by
ordinary array buffers. Pass the original bytes of each named JSON file. The decoder makes a
private copy of each view's exact range before parsing. Archive extraction and transport belong
to the caller.

The decoder identifies the single manifest by `file_type` and validates it against the pinned
OCF v1.2.1 schema. Its seven required file lists may be empty. The optional `financings_files` and
`documents_files` lists may be absent or empty. List entries must reference supplied files exactly
once, with exact case, the correct file type and a matching MD5 checksum. The v1.2.1 file
reference schema requires MD5 and accepts either hex case. The decoder rejects extra files.
Only flat ASCII names are accepted. A name is a dot-separated sequence of nonempty segments,
each beginning with a letter or digit and containing only ASCII letters, digits, underscores or
hyphens. Device names such as `NUL.json` and case-insensitive collisions are rejected. No particular
manifest basename or extension is required.

The decoder uses [strict JSON byte decoding](ocf-json.md) on every file and
[offline schema validation](decisions/0016-ocf-validation.md) on complete files and each object.
It rejects duplicate object IDs, including IDs shared with the issuer. Each issuer authorized
shares adjustment must reference the manifest issuer's exact `id` in its `issuer_id`. The decoder
returns `issuer_mismatch` if they differ. It preserves all fields accepted by the pinned schemas,
including supported older field shapes, decimal strings and manifest timestamp spelling.
Unsupported fields in closed schemas cause rejection. Document objects, including their paths,
URIs and checksums, are retained as metadata for the separate OCF document archive or external
document location. The decoder never opens, fetches or verifies those documents. Ledger
relationships and replay are checked separately by
[M2-T15](tasks/M2/M2-T15-ocf-relationships.md).

## Return value

Success returns `{ ok: true, value }`. The frozen result contains `manifestName`, the complete
`manifest`, the named decoded sibling `files`, `objects` and `importContext`. The issuer is the
first object. Collection order is the order listed below. Within each collection, files follow
the manifest's reference array, and objects follow each file's item array.

1. Stock plans
2. Stock legend templates
3. Stock classes
4. Vesting terms
5. Valuations
6. Transactions
7. Stakeholders
8. Financings
9. Documents

`importContext` follows the [Equity proposal](equity-proposals.md) contract. It includes
`ocf_version`, `issuer_id`, `as_of`, `generated_at`, and `package_sha256`, plus `comments` when
present. The [package digest](decisions/0017-ocf-package-integrity.md) covers the exact names
and bytes and is independent of the order of the supplied files. Rejection returns only
`{ ok: false, code, message }`. The fixed diagnostics omit submitted names, paths, checksums,
IDs and data. No partial package is returned.

## Limits

| Measure | Inclusive maximum |
| --- | ---: |
| Named files, including the manifest | 64 |
| ASCII characters per file name | 128 |
| Raw bytes per file | 8 MiB |
| Raw bytes across the package | 16 MiB |
| OCF objects, including the issuer | 4,096 |
| Batch UTF-8 bytes in PostgreSQL JSONB text | 8 MiB |
| Import context UTF-8 bytes in PostgreSQL JSONB text | 64 KiB |

The existing [per-file JSON limits](ocf-json.md#limits) also apply. The proposal size limits
include the whitespace in PostgreSQL's JSONB text representation. The decoder performs no writes
or network requests and introduces no configuration or dependencies. Its code uses the existing
Node.js 24 runtime and is covered by AGPL-3.0-or-later. The vendored OCF schemas retain their
[separate licence and provenance](decisions/0014-ocf-reference.md).
