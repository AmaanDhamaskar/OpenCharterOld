# Authoritative grant signer contacts

The private signing service resolves an individually assigned mailbox for each
person authorized to sign a grant. For posted awards, start from the original
issuance and holder in the M2 packet. For pending grants, start from the frozen
grant origin and ledger selection. Resolve the holder signing for themselves or
the current representative appointed to sign for the holder or issuer. The
contact record applies to that person. Verify the person's authority for the
exact instrument separately under [ADR 0060](decisions/0060-signing-grant-handoffs.md).

## Protected format

The internal Node helper accepts one ordinary ASCII mailbox under the
[T15 syntax](decisions/0035-signing-metadata.md). The local part has at most
64 characters, the total length is at most 254 bytes, and each DNS label has
1–63 letters, digits or hyphens with a letter or digit at either end.
Display names, comments, lists, whitespace and Unicode addresses are outside
this profile. The ciphertext protects the mailbox bytes with their exact case
and spelling.

The shared payload cipher uses the existing 32-byte company key with the
domain salt `opencharter:grant-contact`. The UTF-8 encoding of this context
serves as HKDF-SHA-256 info and AES-256-GCM associated data.

```text
opencharter:grant-contact:1:authoritative-mailbox:<companyId>:<personId>:<mailboxBindingId>:<contactRecordId>:<contactRevisionId>:<evidenceVersionId>:<keyVersion>
```

The six IDs use lowercase hyphenated UUID syntax. The mailbox binding ID is the
tenant-unique opaque identity of the authoritative mailbox assignment. The
record ID identifies the grant contact and the revision ID pins its immutable
revision. The evidence version ID pins the independent administration evidence.
The positive safe-integer key version identifies the company key used for the
ciphertext. Resolve these values from trusted company state before opening the
contact.

The version 1 wrapper consists of `formatVersion`, `nonce`, `ciphertext` and
`tag`. Binary fields use canonical unpadded base64url. The shared cipher supplies
a fresh 96-bit nonce and a 128-bit tag. The helper rejects unknown fields and
invalid records with fixed failures and clears the temporary plaintext buffers
it owns. The private caller controls the lifetimes of its company key and
mailbox strings. JavaScript strings have no explicit erasure.

This domain is separate from [director contacts](signing-contacts.md), the
[T15 delivery copy](decisions/0035-signing-metadata.md), and envelope content.
An OCF recipient alone confers no signing authority.

## Administration and custody

An authorized administrator confirms the intended individual and their
individually assigned mailbox from evidence independent of the OCF contact,
holder account, draft and requested delivery address. Record the administering
identity, person, mailbox binding, contact revision and supporting evidence
version in the restricted administration audit. Establish corporate capacity
from the current appointment, delegation or holder record. Evidence of mailbox
control establishes control for the exact reviewed assignment.

For each grant review, verify unique persons and mailbox bindings against the
independently resolved signatory set. After authorized opens, compare both
parts of each address case-insensitively to flag duplicates. Case differences
alone cannot establish individual assignment. Plus tags, provider dot rules,
forwarding and aliases can route different spellings to the same inbox.
The administrator verifies individual assignment and resolves shared or
ambiguous destinations before review. Keep plaintext addresses, normalized
addresses and unkeyed mailbox hashes out of indexes, logs and receipts.

Keep ciphertext, authoritative bindings and supporting evidence in private
service custody. Restrict key resolution and plaintext to the authorized
operation. Authorize and commit a scoped sensitive-access audit before
disclosure. Exclude contact contents and evidence from Agent, search, guest
responses and public evidence. Keep access to older revisions subject to
private evidence retention and scoped audits.

## Rotation, withdrawal and use

A company key rotation re-encrypts the same authenticated mailbox revision
under the newly resolved key and key version. Retain the opaque binding,
revision, evidence and exact spelling if the contact remains current. A change
to the mailbox or its supporting evidence establishes a new immutable contact
revision. Recheck live contact, source and signing authority at review, send,
guest verification, signature and completion. Withdrawal, expiry, a changed
revision or unresolved evidence makes the affected pending operation
ineligible. Retire stale invitations and sessions. Require a fresh review,
send decision and recipient verification for the replacement.

For the exact reviewed assignment, create and authenticate the separate T15
delivery copy using its own envelope, review and resource binding. Compare
its mailbox character for character to the current authoritative mailbox and
require exact agreement on the opaque contact and authority references in the
review. A case-only difference requires a fresh review. The private service
must check the live authority and committed send decision and record the
required operation and sensitive-access audits before release. Completion
follows the [Equity handoff](signing-grants-handoff.md) and preserves the
separate authority to submit and approve any ledger proposal.

The helper implements contact encryption and authentication. Administration,
duplicate checks, persistence, key selection, audit commits, authorization and
delivery belong to the private service. This task uses the existing company
key configuration and adds no settings or dependencies. The licence remains
AGPL-3.0-or-later.
