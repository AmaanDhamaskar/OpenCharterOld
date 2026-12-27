# Authoritative director contacts

An administrator establishes a director's delivery mailbox before an envelope
review. In the company record, resolve the director's person and appointment
from the required governance approval. Use independently verified company
evidence to establish the contact revision for that person. The administrator
must confirm that each address belongs to the intended individual and is
individually assigned. Email-code verification demonstrates mailbox control.
Director status, company affiliation and signing authority come from the
governance record and current permissions.

## Mailbox rules

The contact uses the [T15 mailbox syntax](decisions/0035-signing-metadata.md).
Accept one ordinary ASCII address with a dot-separated local part and DNS
domain, up to 64 characters before the @ and 254 overall. Each domain label
has 1–63 letters, digits or hyphens and starts and ends with a letter or digit.
The address is stored and delivered with its exact spelling. Display names,
quoted local parts, comments, lists, whitespace and Unicode addresses are
outside the accepted syntax.

Require separately resolved and authenticated contact revisions for the two
directors in one company. Treat both parts of each address as
case-insensitive when checking for duplicates. This deliberately rejects
case-only differences even on providers that distinguish local-part case.
Provider aliases, plus addressing, ignored dots, forwarding and shared inboxes
can make different strings reach the same destination. The duplicate check
compares spellings without provider-specific alias rules. Confirm individual
mailbox assignment during administration. Compare the live contact to the
immutable reviewed address character for character, so a case-only change
requires a new review just like a new contact revision with identical spelling.

## Protection

The internal Node signing helper uses the shared payload cipher and the
existing 32-byte company key. The ciphertext contains just the ASCII mailbox
bytes, bounded at 254 bytes. Version 1 uses the domain salt
`opencharter:director-contact` and the following UTF-8 bytes as both
HKDF-SHA-256 info and AES-256-GCM associated data.

```text
opencharter:director-contact:1:authoritative-mailbox:<companyId>:<personId>:<contactRecordId>:<contactRevisionId>:<evidenceVersionId>:<keyVersion>
```

The five IDs use canonical lowercase hyphenated UUID syntax. Use the immutable
version ID of the evidence source. The positive safe integer key version
identifies the company key used for encryption. The regular shared wrapper
carries the format version, fresh nonce, ciphertext and tag in canonical
unpadded base64url for byte fields. The helper clears its own plaintext byte
buffers. The private caller manages its company key and the lifetime of
plaintext strings, which JavaScript cannot explicitly erase.

Keep contact data and source bindings in private service storage with scoped
access. Exclude them from Agent inputs, search and guest responses, including
contact lists and evidence references. Compare addresses transiently after
authorized opens and keep mailboxes, normalized addresses and unkeyed mailbox
digests out of indexes, logs, URLs and public receipts. Both signing modes
use the company key for contact records. The shared sealed document key
cannot open these records.

## Administration and review

Resolve the tenant, person, active contact record and revision, evidence
version and appropriate company key from authenticated state before opening.
Record the administrator, person, record, evidence version and contact
revision in the restricted administration audit. Authorize sensitive access
for the caller and operation and commit its scoped audit before any
disclosure. An edit establishes a new immutable revision. Retain old
revisions according to the deployment's private evidence retention rules.

For each review, bind the exact protected contact record, revision, evidence,
person and mailbox to the required appointment and recipient assignment. Use
[T15 private signing metadata](decisions/0035-signing-metadata.md) to encrypt
a separate delivery copy for that assignment, under its own resource,
envelope and immutable review binding. Read that copy under its authorized
purpose and compare it and the immutable identity binding to the
independently opened live contact. A company key rotation may re-encrypt the
same revision with a new authenticated key version. Review equality
compares the identity, evidence revision and exact plaintext, so rotation
alone can preserve the review.

Recheck the current contact and appointment at review, dispatch, guest
verification, signing and closure. A revision, evidence or mailbox mismatch
stops the affected pending action. Retire stale invitations and sessions,
and require a fresh review, send decision and recipient verification before
proceeding. [Signing authority and lifecycle](signing.md#linked-governance-and-equity-records)

The helper covers contact protection and comparison. Persistence, live
authority, audit commits and dispatch belong to the private service. Use the
existing company key configuration. This task adds zero dependencies or
configuration settings and uses the existing AGPL-3.0-or-later licence.
