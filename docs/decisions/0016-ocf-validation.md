# 0016 Offline OCF validation

OpenCharter uses the unchanged OCF v1.2.1 draft-07 schemas pinned in [decision 0013](0013-equity-boundaries.md). The validation entry statically imports all 188 schemas, registers each canonical `$id` locally and compiles them synchronously. CI compares the registry with the vendored inventory and compiles every entry. The two upstream `x-ocf-*` annotations have no validation effect. Internal `$ref`s use this registry and AJV's built-in draft-07 meta-schema.

## API and bundling

- `@opencharter/equity/validation` is a Node.js entry. It uses Node's proxy detection and AJV's synchronous runtime code generation on the pinned schemas. Import it in the trusted server or worker. The root `@opencharter/equity` import remains the pure arithmetic entry and carries neither AJV nor the schema bundle.
- `validateOcfObject(input)` selects the official schema by the value's own `object_type`. `validateOcfFile(expectedFileType, input)` takes an explicit supported `OcfFileType` such as `OCF_MANIFEST_FILE` and checks that the file declares that same type. `OCF_FILE_TYPES` lists all ten supported file types. The manifest pins `ocf_version` to `1.2.1`.
- The legacy `TX_PLAN_SECURITY_*` tags use the official alias schemas. Pinned version dispatchers use the specification's `anyOf`, including common fields accepted by either grant shape. The validator returns no inferred version. Mixed incompatible fields and file discriminator mismatches fail validation.
- Success returns `{ ok: true, value }` with the original validated value. No data is changed, coerced, defaulted or removed. Monetary amounts and quantities retain their exact decimal text. Keep the validated snapshot stable through use. Errors return `{ ok: false, code, message }` with one fixed diagnostic. The API exposes no AJV errors, paths, dynamic keys or values.
- `OCF_VALIDATION_LIMITS` defines the decoded input limits. Nesting is capped at 40 edges, visits at 100,000 values, arrays at 10,000 entries, objects at 128 fields, individual keys and strings at 16,384 UTF-16 code units and total key and string text at 4,194,304 code units. Only ordinary JSON-shaped values with exact safe integer numbers are accepted. The guard rejects negative zero, unsafe or non-integer numbers, sparse arrays, getters, proxies, cycles, invalid UTF-16, NUL and prototype or schema-control keys.
- This entry accepts decoded values. The package decoder owns the byte limits, strict UTF-8, duplicate-key and exact numeric-token checks. It also checks bundle filenames, checksums and cross-file references. Ledger reference and approval checks remain on their trusted write paths.

## Dependency pins and licences

Verified the stable npm releases and the AJV [schema](https://ajv.js.org/json-schema.html), [options](https://ajv.js.org/options.html) and [formats](https://ajv.js.org/guide/formats.html) documentation for this task.

| Package | Pinned version | Licence |
| --- | --- | --- |
| `ajv` | `8.20.0` | MIT |
| `ajv-formats` | `3.0.1` | MIT |
| `fast-deep-equal` | `3.1.3` | MIT |
| `fast-uri` | `3.1.9` | BSD-3-Clause |
| `json-schema-traverse` | `1.0.0` | MIT |
| `require-from-string` | `2.0.2` | MIT |

Only `date`, `date-time` and `email` are registered, all in full mode. AJV's strict type and required-property authoring checks are disabled for the OCF `allOf` inheritance patterns. The underlying draft-07 constraints still apply. Strict schema and number checks remain enabled. There is no external resolver or filesystem lookup during validation. Upstream schema licensing and notices remain with the vendored files.
