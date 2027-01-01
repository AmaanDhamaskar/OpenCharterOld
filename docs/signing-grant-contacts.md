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

## Check the live roster

The private `checkProtectedGrantRoster` helper handles both standard Equity
profiles. Provide the immutable T237 review inputs, independently read T04 row
and current selected origin. Compose that origin from the authorized T273
pending source or the T274 reassembled posted source with the exact review
scope. Resolve the current ledger head and original source versions through
the existing Equity paths. For T236 historical coverage, read the original
authoritative rows retained at the review cutoff. The v2 commitment pins the
contact record, revision and evidence. Resolve the opaque mailbox binding and
authority expiry from those independently retained immutable rows. Verify
current records separately.

Supply fresh company-qualified source rows, the complete set of execution
requirements and the exact assignment and principal for each requirement.
Resolve the current party link and individual from trusted identity records.
For a self signer, the logical party link identifies the same individual.
For each representative, supply an independently resolved, current
organization record for the same company and organization ID as the party
link and review. A representative becomes ineligible if the organization
retires, even if the link and appointment remain current. Supply the person's
appointment or delegation for the exact party and instrument version, with
its full version, valid-from and expiry instants, and the exact eligible
evidence linked to that authority version, including its owning record ID.
Supply the current T275 contact revision and its independently resolved,
eligible evidence tied to the same person, record, revision and mailbox
binding. Read both exact nonprivileged Equity source versions with current
eligibility. The corporate consent may remain separate evidence.

For a posted grant, supply the verified recipient name and mailbox and the
packet digest from the continued T274 packet selection, together with the
complete `holder` binding returned by T274. That binding identifies the company,
original stakeholder row and OCF ID, person, exact instrument version,
contact record and revision, contact evidence version, opaque mailbox binding,
and self or representative authority. Representative authority includes the
organization, record, full version, evidence document and version, and expiry.
That person may be one of several authorized representatives. These coordinates
must agree with the reviewed and current holder before either protected
mailbox opens. The packet name and mailbox must match the selected person's
current name and authenticated mailbox exactly, including case.

Resolve the live UTC instant from the private operation's trusted clock
after acquiring the locks, preserving microseconds. Keep it separate from
the frozen source cutoff and client clocks. Use the existing
[private transaction profile](signing-service.md#physical-transaction-profile).
Derive the tenant and actor from a verified session or private job context.
Acquire the company, membership and operation locks in the established order
before the fresh reads, and hold them through the authorized effect and
audit. Recheck the current reviewer, source grant, operation actor,
envelope lifecycle, release authorization and exact human send decision
through their existing paths. Resolve each key in private custody. Apply
the scoped sensitive-access audit and operation audit requirements before
any release, with redacted references in denials and receipts.

The helper recomputes and verifies the T237 commitment, matches the exact
live records, and opens each current T275 mailbox and its reviewed T15 copy
under their independent contexts. It compares exact spelling and rejects
case-insensitive duplicates across the full assignment set. Its fixed private
result carries no mailbox, key, evidence, authority record, or diagnostic.
The caller owns any later audited reads or delivery. Administration,
persistence, authorization, audit commits and effects remain private service
responsibilities. This uses the configured company keys, Node.js and
MIT-licensed Zod under the repository's AGPL-3.0-or-later licence.
