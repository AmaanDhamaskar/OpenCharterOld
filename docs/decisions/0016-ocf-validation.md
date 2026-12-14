# 0016 Offline OCF validation

OpenCharter uses the unchanged OCF v1.2.1 draft-07 schemas pinned in [decision 0013](0013-equity-boundaries.md). The validation entry statically imports all 188 schemas, registers each canonical `$id` locally and compiles them synchronously. CI compares the registry with the vendored inventory and compiles every entry. The two upstream `x-ocf-*` annotations have no validation effect. Internal `$ref`s use this registry and AJV's built-in draft-07 meta-schema.

## API and bundling

- `@opencharter/equity/validation` is a Node.js entry. It uses native type checks and AJV's synchronous runtime code generation on the pinned schemas. Import it in the trusted server or worker. The root `@opencharter/equity` import remains the pure arithmetic entry and carries neither AJV nor the schema bundle.
- `validateOcfObject(input)` selects the official schema by the value's own `object_type`. `validateOcfFile(expectedFileType, input)` takes an explicit supported `OcfFileType` such as `OCF_MANIFEST_FILE` and checks that the file declares that same type. `OCF_FILE_TYPES` lists all ten supported file types. The manifest pins `ocf_version` to `1.2.1`.
- The legacy `TX_PLAN_SECURITY_*` tags use the official alias schemas. Pinned version dispatchers use the specification's `anyOf`, including common fields accepted by either grant shape. The validator returns no inferred version. Mixed incompatible fields and file discriminator mismatches fail validation.
- Success returns `{ ok: true, value }` with the original validated value. No data is changed, coerced, defaulted or removed. Monetary amounts and quantities retain their exact decimal text. Keep the validated snapshot stable through use. Errors return `{ ok: false, code, message }` with one fixed diagnostic. The API exposes no AJV errors, paths, dynamic keys or values.
- `OCF_VALIDATION_LIMITS` defines the decoded input limits. Nesting is capped at 40 edges, visits at 100,000 values, arrays at 10,000 entries, objects at 128 fields, individual keys and strings at 16,384 UTF-16 code units and total key and string text at 4,194,304 code units. Only ordinary JSON-shaped values with exact safe integer numbers are accepted. The guard rejects negative zero, unsafe or non-integer numbers, sparse arrays, getters, proxies, boxed primitives even with replaced prototypes, raw JSON wrappers, cycles, invalid UTF-16, NUL and prototype or schema-control keys.
- This entry accepts decoded values. The package decoder owns the byte limits, strict UTF-8, duplicate-key and exact numeric-token checks. It also checks bundle filenames, checksums and cross-file references. Ledger reference and approval checks remain on their trusted write paths.

## Dependency pins and licences

Verified the stable npm releases and the AJV [schema](https://ajv.js.org/json-schema.html), [options](https://ajv.js.org/options.html) and [formats](https://ajv.js.org/guide/formats.html) documentation for this task.

| Package | Pinned version | Licence |
| --- | --- | --- |
| `ajv` | `8.20.0` | MIT |
| `fast-deep-equal` | `3.1.3` | MIT |
| `fast-uri` | `3.1.9` | BSD-3-Clause |
| `json-schema-traverse` | `1.0.0` | MIT |
| `require-from-string` | `2.0.2` | MIT |

The registry supplies `date`, `date-time` and `email` through AJV's format API. AJV's strict type and required-property authoring checks are disabled for the OCF `allOf` inheritance patterns. The underlying draft-07 constraints still apply. Strict schema and number checks remain enabled. There is no external resolver or filesystem lookup during validation. Upstream schema licensing and notices remain with the vendored files.

The registry applies `uniqueItems` with a `Set` of canonical JSON values. Identifier values such as `__proto__` can appear once in a unique array. Object member order has no effect on equality. The decoded input limits bound the work.

Dates and timestamps follow the RFC 3339 `full-date` and `date-time` productions. Numeric offsets use `±HH:MM`. The leap second table records the IANA UTC dates through the December 2016 insertion and must be updated when IANA publishes another adjustment. [Draft-07 §7.3.1](https://json-schema.org/draft-07/draft-handrews-json-schema-validation-01.html#rfc.section.7.3.1), [RFC 3339 §§5.6–5.7](https://www.rfc-editor.org/rfc/rfc3339.html#section-5.6), [IANA leap seconds](https://data.iana.org/time-zones/tzdb/leap-seconds.list)

Stored OCF contact addresses follow the RFC 5322 `addr-spec` grammar specified by draft-07. This includes quoted local parts, domain literals, comments and folding whitespace (CFWS), and the obsolete productions defined for interpreting existing addresses. Accepted addresses retain their original text. Validation is offline and subject to the decoded input limits. SMTP mailbox limits and DNS checks belong to delivery. [Draft-07 §7.3.2](https://json-schema.org/draft-07/draft-handrews-json-schema-validation-01.html#rfc.section.7.3.2), [RFC 5322 §3.2](https://www.rfc-editor.org/rfc/rfc5322.html#section-3.2), [RFC 5322 §3.4.1](https://www.rfc-editor.org/rfc/rfc5322.html#section-3.4.1), [RFC 5322 §4](https://www.rfc-editor.org/rfc/rfc5322.html#section-4)
