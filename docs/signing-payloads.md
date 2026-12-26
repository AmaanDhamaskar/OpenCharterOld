# Standard signing payloads

The Node signing package protects the private bytes of a standard envelope with
the per-envelope key from [decision 0029](decisions/0029-standard-envelope-keys.md).
The same protection applies to standard viewer-only secure send. Use the
[signing authorization and release rules](signing.md) to decide which recipient
may access each resource.

## Scope and byte limits

Obtain the key and the expected context from the authorized envelope, immutable
review and resource records. The context has exactly seven own enumerable data
fields: `mode`, `companyId`, `envelopeId`, `reviewRevisionId`, `resourceId`,
`purpose` and `keyVersion`. The mode must be `standard`. IDs are hyphenated GUIDs
canonicalized to lowercase. Use the immutable review GUID and the separate
positive safe integer key version. Never use the revision number as the key
version or allow serialized ciphertext to supply the expected context.

Use the GUID of the exact resource being protected. The bound purpose determines
the meanings and inclusive byte limits below.

- `input-pdf` protects one reviewed source PDF resource up to 8 MiB.
- `entered-fields` protects one private field value record up to 64 KiB.
- `sealed-pdf` protects one completed PDF artifact up to 24 MiB, including the
  digital signature. The name refers to the instance seal on a standard PDF.
- `certificate` protects one completion certificate artifact up to 256 KiB,
  including private signer and evidence details.
- `private-metadata` protects one private metadata record up to 64 KiB,
  such as a restricted identity or audit projection for a standard envelope.

The cipher accepts byte strings from zero through the stated limit. The caller
validates content, serialization, aggregate document limits and the authorized
resource type. Size checks precede encryption output allocation and ciphertext
decoding. Ingress must also limit request and file sizes before buffering or
parsing them. The [PDF processing profile](signing-pdf.md) sets additional
aggregate and processing limits.

Protect entered fields, certificates and metadata in their respective contexts.
Authorization to read a PDF does not confer access to these records. Sealed mode
content uses a browser-derived key, and routing metadata for sealed delivery
uses a separate server key boundary.

## Format and memory handling

The shared cipher stores exactly `formatVersion`, `nonce`, `ciphertext` and `tag`.
Format version is `1`. The last three fields use canonical, unpadded Base64url.
Each seal uses a fresh 12-byte nonce and a 16-byte tag. Ciphertext has the same
decoded byte length as the input, with a maximum encoded length of
`ceil(4 × limit / 3)` characters. The domain and exact associated data are
specified in [decision 0031](decisions/0031-standard-envelope-payloads.md).

The caller owns the input 32-byte envelope key and plaintext views. Keep them in
private process memory, avoid concurrent mutation and clear them with
`fill(0)` in `finally` blocks after use. Open returns a fresh buffer only after
authentication. The caller must similarly clear that buffer. The shared cipher
clears its temporary derived key and provisional plaintext. Keep private inputs,
raw errors and plaintext out of diagnostics. The helper returns a fixed failure
message per operation.

Keep ciphertext with the independently trusted record identifiers and matching
wrapped key revision. The caller enforces current authority and prevents stale
releases. Binding to a review revision prevents cross-revision replay.
Authentication permits re-opening an unchanged ciphertext within its exact
context. The persistence layer governs which resource and key revisions are
current. There is no new configuration or dependency.
