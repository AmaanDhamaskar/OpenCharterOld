# Verify an offline owner certificate decision

The private control boundary authenticates the exact [T103 owner decision](signing-owner-record.md)
using the separately pinned deployment owner identity in [ADR 0046](decisions/0046-certificate-activation.md).

## Independent provisioning

Construct the private verifier from deployment-managed, read-only provisioning. Supply a plain or
null-prototype record whose six fields are enumerable own data properties.

| Field                   | Provisioned value                                                    |
| ----------------------- | -------------------------------------------------------------------- |
| `deploymentId`          | The independently configured deployment's canonical nonzero UUID     |
| `companyId`             | The canonical nonzero UUID resolved from trusted company scope       |
| `purpose`               | Exactly `document-seal`                                              |
| `ownerId`               | The local account name from owner provisioning                       |
| `approvalProfile`       | Exactly `ed25519-software-v1`                                        |
| `ownerPublicKeySpkiDer` | The pinned canonical Ed25519 SubjectPublicKeyInfo DER in a byte view |

Resolve these values before processing the approval. Provision the owner account, profile and
public key out of band and apply trust changes through the separately audited provisioning path.
Resolve company scope from trusted control state. Each verifier is bound to one provisioned
scope and snapshots its configuration at construction. Construct a fresh verifier from the
current configuration after an authorized provisioning change.

The public key is exactly 44 bytes of DER, with an Ed25519 algorithm identifier with absent
parameters and a 32-byte public key in the BIT STRING. Check the exact DER framing before using
Node's `createPublicKey` with the DER SPKI format, require Ed25519, and require that the platform
exports the identical SPKI bytes. Derive the lowercase hexadecimal `ownerKeySha256` from the
SHA-256 of the entire DER. Decisions only carry that identity commitment. Trust the key from
independent provisioning for every verification. A policy that requires hardware proof, an
unknown approval profile and malformed provisioning all produce the same denial.
[Node public-key import](https://github.com/nodejs/node/blob/v24.23.0/doc/api/crypto.md#L4283-L4350)

## Private verification

Pass the exact canonical T103 decision bytes and a detached 64-byte raw Ed25519 signature as
separate Uint8Array or Buffer views with non-shared backing storage. Each input is snapshotted once.
The T103 reader validates canonical byte equality and returns a frozen decision with immutable
ASCII text. Check the exact provisioned deployment, company, purpose, owner, profile and key
identity against that same record. Use Node's one-shot `crypto.verify(null, data, key, signature)`
on its canonical ASCII bytes with the pinned Ed25519 public key.
[Node verification](https://github.com/nodejs/node/blob/v24.23.0/doc/api/crypto.md#L6719-L6775)

Successful verification returns the immutable T103 record for subsequent private checks with a
type that marks authenticated output. Invalid provisioning or verification returns a fixed
`null` denial with no diagnostics. The signature authenticates the exact decision, including its
operation, scope, history and material commitments, as a statement signed by the pinned key.
The offline console and its custody policy establish fresh owner reauthentication and explicit
confirmation for the supported software profile.

## Subsequent checks

Before any transition or issuer access, verify the live trusted scope, exact predecessor and
target or active version against locked state. Check operation ID reuse and recover only the
protected receipt on an exact authenticated replay. Evaluate qualified clock bounds against the
decision window and applicable certificate validity. For candidate operations, match independent
qualification evidence and exact staged custody versions, enforce key reservation and obtain
bound issuer requalification. Check supervisor ownership, incident state, independent transition
evidence and the durable checkpoint through commit and reconciliation. Apply the
[installation sequence](signing-activation.md#installation-and-concurrency) for these gates.
Envelope actions still require their own live workspace and envelope approvals.

The helper takes a public-key pin and returns authenticated decision data. Key custody,
production signing, storage and certificate changes belong to separate service paths. The helper is internal to the signing package
and uses Node platform APIs and the existing Zod dependency. It adds no dependencies, external
services, configuration loader or licence changes. Tests generate disposable signing credentials
in memory.
