# Canonical document seal owner decisions

The offline owner console and private control service share one byte representation for the
exact [deployment owner decision](signing-activation.md#owner-authorization).
[Proposed decision 0070](decisions/0070-owner-decision-encoding.md) records the format choice.

## Record encoding

The wire payload is at most 1,280 bytes and consists of one flat ASCII JSON object. Each member
name and value is a double-quoted ASCII string. Sort member names in ascending ASCII byte order.
Use a single colon between name and value and a single comma between members. Include each field
exactly once. The grammar admits braces, the specified punctuation, and the exact value
alphabets below. Whitespace outside strings, duplicate and unknown names, escape sequences,
byte order marks, newline terminators and trailing bytes are invalid. Compare byte-for-byte
against the validated canonical record. Identifier and digest comparisons use exact bytes.

The console-side helper accepts only a plain object or a null-prototype object with enumerable
own string data fields and at most 23 fields. Import accepts only a complete Uint8Array or Buffer
view of the wire bytes with non-shared backing storage. Each channel snapshots its input once.
Both return the frozen decision and its immutable canonical text. Convert that text to bytes
with ASCII for later signing or verification. Keep the confirmed result through signing so
that later changes to the original object or byte view cannot change the signed payload.

### Common fields

| Field                                      | Wire rule                                                              |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| `domain`                                   | Exactly `opencharter:document-seal:owner-decision`                     |
| `formatVersion`                            | Exactly `1`                                                            |
| `purpose`                                  | Exactly `document-seal`                                                |
| `deploymentId`, `companyId`                | Exact nonzero UUID in lowercase hexadecimal 8-4-4-4-12 form            |
| `ownerId`                                  | Exact provisioned local account name matching `[a-z_][a-z0-9_-]{0,31}` |
| `ownerKeySha256`                           | SHA-256 of the canonical approval-key SubjectPublicKeyInfo DER         |
| `approvalProfile`                          | `ed25519-software-v1` or `ed25519-hardware-v1`                         |
| `operationId`                              | Fresh UUIDv4 in lowercase hexadecimal 8-4-4-4-12 form with RFC variant |
| `decidedAtMs`, `notBeforeMs`, `notAfterMs` | UTC milliseconds since the Unix epoch                                  |
| `expectedGeneration`, `nextGeneration`     | Scoped history generations in canonical decimal                        |
| `operation`, `reason`                      | Exact pair from the operation table                                    |

Every digest is exactly 64 lowercase hex characters. The operation ID uses version nibble 4
and variant nibble 8, 9, a or b. Generate and reserve IDs through the later console and replay
controls. The two approval profile identifiers name separate policies. The later verifier must
deny a hardware requirement until it can establish that profile's required evidence.

Canonical unsigned decimal uses only ASCII digits, with no sign and no leading zero except
the single digit `0`. Time fields fit in 0 through 253402300799999, the last millisecond before
year 10000 UTC. Require `notBeforeMs <= decidedAtMs < notAfterMs` and a window of at most
86,400,000 milliseconds. The acceptance interval starts inclusively and ends exclusively.
Versions and generations are bounded by 9223372036854775807, the positive PostgreSQL bigint
maximum. Require `nextGeneration = expectedGeneration + 1` using exact integer arithmetic.
Only setup has predecessor zero. Every other operation requires a positive predecessor.
Certificate versions are positive and cannot exceed the expected generation. A certificate's
version is the generation in which it was selected. Later changes can advance the generation
without changing that certificate version.

### Operation fields

| Operation    | Reason codes                                  | Additional fields and meaning                                                                                |
| ------------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `setup`      | `initial-setup`                               | Candidate fields. Create the first selection from generation zero.                                           |
| `reactivate` | `resume-issuance`                             | Candidate fields. Select a fresh candidate in a reconciled inactive scope with existing history.             |
| `replace`    | `planned-rotation`, `expiry`, `policy-change` | Candidate fields and `replacedVersion`. Retire that active version and select the candidate atomically.      |
| `retire`     | `service-closure`, `expiry`, `policy-change`  | `targetVersion`, `targetLeafPinSha256`. Retire that active version.                                          |
| `revoke`     | `suspected-compromise`, `policy-change`       | `targetVersion`, `targetLeafPinSha256`. Revoke that exact active or inactive version.                        |

The reason code is part of the confirmed decision. The operation determines the exact required
and allowed fields. The retirement and revocation target pin is the SHA-256 of the target's exact
historical leaf DER. The replacement version selects its predecessor certificate within the exact
scope and generation. The later state check resolves that version against the active selection.

Retirement or revocation of the active certificate can leave the scope inactive. Before
reactivation, check under the scope lock that the positive history generation and inactive
selection match the independent checkpoint. The authenticated incident control path must
resolve any incident latch before issuer requalification or dispatch of the change commit.
A revocation that triggered an incident stop must be recorded and reconciled before the
stop can be resolved. Keep issuance closed until the new eligible selection is committed
and independently reconciled.

| Field                       | Wire rule                                                          |
| --------------------------- | ------------------------------------------------------------------ |
| `leafPinSha256`             | SHA-256 of exact leaf DER                                          |
| `candidateExpiresAtMs`      | Exact leaf expiry as UTC Unix milliseconds on a whole second       |
| `sealProfile`               | Exactly `pdf-seal-v1`                                              |
| `bundleSha256`              | SHA-256 of the exact protected bundle bytes                        |
| `certificateSetSha256`      | SHA-256 of the framed certificate set specified below              |
| `qualificationReportSha256` | SHA-256 of the original exact protected qualification report bytes |

Candidate expiry must be greater than or equal to the exclusive end of the acceptance window.
Report and bundle digests cover the original exact bytes. The report binds the qualified runtime,
policies, evaluation time and capacity result. A change to the bundle, ordered certificate set
or report changes the corresponding commitment and requires fresh owner confirmation. The closed schema
restricts the reason to an enumerated code and the evidence to the listed commitments and candidate
fields. Custody metadata and secrets stay in the separate T64 custody paths.

Apply the [owner confirmation](signing-activation.md#owner-authorization) and
[installation sequence](signing-activation.md#installation-and-concurrency) for setup and
replacement to reactivation. Before reactivation confirmation, recompute and match the exact
leaf pin, expiry, seal profile, bundle and certificate set commitments, and original report
digest against independently retained, authenticated qualification evidence. Require a fresh
dedicated leaf key and a durable deployment-wide reservation of its authenticated public-key
identity before private issuer access. Allow one bounded issuer-side requalification per
transition attempt. Bind the authenticated result to the exact live reservation, owner
decision and immutable staged bundle and secret versions. Recheck the reservation and
successful requalification under the state locks before acceptance. Retain the reservation
through independent reconciliation and make the key binding permanent on commit.

## Certificate set commitment

The input is a dense ordered array of one to eight distinct, nonempty DER byte views containing
at most 65,536 bytes in total. The qualified path producer supplies the exact public DER from
leaf to root. A self-signed leaf has a one-element path. Require the qualified producer to establish
certificate parsing, order, policy and CMS capacity before owner confirmation. The commitment
helper consumes DER as opaque bytes, preserves input order and rejects exact duplicate certificates.

Hash exactly the following frame with platform SHA-256. Encode the digest in lowercase hex.

1. The ASCII bytes of `opencharter:document-seal:certificate-set:v1` followed by one NUL byte.
2. The certificate count as one unsigned byte.
3. For each certificate in leaf-to-root order, its byte length as a four-byte unsigned
   big-endian integer, followed immediately by its exact bytes.

### Independent framing vector for the native producer

This vector uses synthetic DER sequence values solely to test framing. With first bytes
`3003020101` and second bytes `300402020100`, the complete frame in hex is

```text
6f70656e636861727465723a646f63756d656e742d7365616c3a63657274696669636174652d7365743a7631000200000005300302010100000006300402020100
```

The expected SHA-256 is `802955261cf2784399d52cc1c44e9e8a4cba115c271661a14de17b505f92a78a`.
The [owner decision tests](../packages/signing/src/activation/owner-decision.test.ts) also
pin literal wire bytes for setup, replacement and revocation of an inactive historical target.

## Private import and subsequent checks

Each helper reports a fixed failure message with no cause or validation details.
The decision helpers return `Invalid owner certificate decision.` and the certificate set
helper returns `Invalid certificate set.` for invalid inputs.

A later import authenticates the canonical bytes with the independently provisioned approval
key and checks the exact owner, key identifier, approval profile and deployment scope. Match the
leaf pin and candidate commitments against independent, authenticated qualification evidence.
Check operation ID reuse against an authenticated exact receipt before any effect. A conflicting
reuse fails. An exact replay only recovers its existing receipt. Require the full qualified clock
uncertainty interval to fit inside the applicable acceptance window and certificate validity, then resolve
the exact company, predecessor, target or active version, checkpoint and staged custody against
current locked state. Use the [activation contract](signing-activation.md#installation-and-concurrency)
for reservation, issuer requalification and atomic acceptance. Current envelope approval is a
separate check before any sealing operation.

The private helpers use the existing Zod dependency and Node platform APIs. They require no
configuration or additional licences. Deployment authority, keys, clocks and custody are
provisioned in later work.
