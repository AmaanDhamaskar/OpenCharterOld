# 0035 Private delivery and signing evidence

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T15 review](../reviews/tasks/M4-T15.md) |
| Task | [M4-T15](../tasks/M4/M4-T15-signing-metadata.md) |

## Context

Both signing modes require the deployment to route mail and preserve
server-observed signing evidence. A sealed envelope shares browser-held
decryption material across its authorized document recipients. Routing
and private evidence require their own protection and access checks.

## Decision

The Node worker uses the internal `sealSigningMetadata` and
`openSigningMetadata` helpers with the existing 32-byte company key.
They accept two exact projections.

| Purpose | Private projection | Resource GUID |
| --- | --- | --- |
| `delivery-contact` | The exact approved recipient email. Accept one ordinary ASCII mailbox with at most 64 characters before the @ and 254 overall. Each domain label has 1–63 letters, digits or hyphens and starts and ends with a letter or digit. Delivery requires a valid mailbox. | The immutable version of the reviewed contact used for delivery. |
| `signing-evidence` | One server-observed bare IPv4 or IPv6 address and its provenance. Use `direct` for a directly observed client address, `trusted-proxy` for an address obtained through configured trusted ingress, or `unavailable` with a null address when neither is established. | The exact private evidence resource referenced by the committed signing event. |

The version 1 format uses canonical UTF-8 JSON, capped at 384 bytes.
The serializer writes `purpose` first. It then writes `email` for the
contact or `addressSource` followed by `ipAddress` for evidence.
The shared payload cipher derives a context-specific AES-256-GCM key with
HKDF-SHA-256 using the company key, domain salt
`opencharter:signing-metadata` and the following UTF-8 bytes as both HKDF
info and associated data.

```text
opencharter:signing-metadata:1:<companyId>:<envelopeId>:<reviewRevisionId>:<mode>:<assignmentId>:<resourceId>:<purpose>
```

All five IDs are lowercase hyphenated GUIDs. The review revision GUID
identifies the exact immutable review. A new review or resource revision
gets a new binding even when the private value is unchanged. The mode is
`standard` or `sealed`. The existing cipher generates a fresh 96-bit nonce
and a 128-bit authentication tag. The stored wrapper contains
`formatVersion`, `nonce`, `ciphertext` and `tag` with canonical unpadded
base64url encoding for the byte fields. The helpers clear their own
serialized and decrypted plaintext buffers on success or failure. The
worker owns its company key and controls the lifetime of the returned
private strings. JavaScript provides no explicit erasure for strings.

## Access and consequences

- Before writing or opening metadata, the private signing service resolves
  the company key, envelope, mode, immutable review, recipient assignment,
  resource and purpose independently from authenticated state. Use the
  approved mailbox and any required current authoritative contact
  revision to construct the contact projection. A guest or draft-supplied
  address carries no authority. Take an evidence address from the direct
  ingress peer or a configured trusted proxy that replaces incoming
  forwarding headers. Record unavailable when provenance is uncertain.
- Before disclosure, the service checks the caller's current authority
  and exact purpose and commits the scoped sensitive-access audit. For
  signing evidence it verifies the committed event and its evidence
  reference independently of the ciphertext. The event already binds
  opaque principal identity, action and trusted time. An authorized
  completion certificate can resolve the signer's identity from the
  corresponding reviewed contact and recorded mailbox verification
  under the same access controls. Encryption checks the expected binding.
  Caller authorization, provenance and audit commits belong to the service.
- In both modes the deployment can read these approved contacts and
  audited observations. Send only the address required by mail transport.
  Keep contact and address values out of public evidence, storage names
  and diagnostics. Passphrases, keys and decrypted sealed PDFs, previews,
  filled fields and final artifacts stay in authorized browsers. Private
  completion evidence stays outside the shared content key and candidate
  PDFs. Guest credential storage and optional viewer analytics use their
  own paths. Disabling or purging analytics leaves signed-action evidence
  intact.

There are no new configuration switches, dependencies, package exports
or licence changes. Runtime key resolution, storage, audit, mail delivery
and browser flows remain integration work.

## Alternatives considered

Using the standard envelope key for this metadata would require another
key strategy for sealed routing. Using the shared sealed key would expose
evidence to every holder of that key. A separate company-key domain
supports the same restricted worker operations in both modes.
