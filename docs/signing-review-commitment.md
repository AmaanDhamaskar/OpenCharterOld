# Signing review assignment commitment

[M4-T78](tasks/M4/M4-T78-review-assignment-commitment.md) adds the internal
Node helper `computeReviewAssignmentCommitment(input)`. It returns a
32-byte assignment commitment for one exact review. This value supplies
the assignment component of the [complete review commitment](tasks/M4/M4-T79-envelope-review-commitment.md).

## Inputs and correspondence

Supply a decoded record with these keys.

| Key           | Source                                                                                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`     | Independently resolved `companyId`, `envelopeId`, `reviewRevisionId`, `reviewRevisionNumber`, `purpose` and `mode`.                                                                 |
| `review`      | The complete [T16 document grant review](signing-grants.md), with `plan`, `mode`, `reviewedDocuments` and `grants`. The helper reruns T02 plan, T14 placement and T16 grant checks. |
| `assignments` | [T09 recipient rows](signing-resources.md) with `purpose`, `assignmentId`, `principalId`, `contactVersionId`, `role`, `routing`, `serialSlot` and `wrappedDeliveryContact`.         |
| `documents`   | T21 document rows with `purpose`, `documentId`, `documentVersionId`, `documentSlot` and `pageCount`.                                                                                |
| `grants`      | T21 grant rows with `assignmentId`, `documentId`, `documentVersionId` and `access`.                                                                                                 |
| `fields`      | T22 field rows with `fieldId`, `fieldSlot`, `assignmentId`, `documentId`, `documentVersionId`, `recipientRole`, `kind`, `pageCount`, `pageNumber`, `x`, `y`, `width` and `height`.  |

Each row also supplies all context keys except `purpose`, which is
explicit only on the recipient and document rows. Use the camel-case
projection of the listed database columns. The storage timestamp on
T09 rows is outside this projection. The plan's recipient IDs are T09
assignment IDs. Resolve the complete row sets independently of the
proposed plan. During creation use the independently frozen facts and
the preallocated identities for the pending review. During verification,
resolve the complete immutable row sets in the same review context.
The caller supplies both sides of the correspondence.

The helper requires exact coverage, matching identifiers, versions,
routing, access flags and geometry. Document and field slots are
one-based and contiguous in the plan array order. Serial slots follow
the explicit plan routing order. Parallel slots are null. Reordering
stored rows, reviewed document facts, plan recipient records or grant
sets preserves the digest. Changing a slot, serial route, access grant
or protected delivery binding changes the digest or fails validation.

Standard signing permits serial or parallel routing and narrowing
document access within the T16 rules. Standard secure send uses viewers
and has an empty field set. Sealed signing requires every signer to
receive preview and download access for every document, in either
routing profile.

The projection accepts decoded plain data with bounded arrays, records
and scalars. It requires lowercase hyphenated GUIDs in the context and
row projections. T02 and T16 normalize plan and grant GUIDs before
comparison. T29 bounds this projection to eight documents, 128 pages
per document and 200 total pages. Document version IDs are distinct.
There are at most 64 recipients, 512 grant pairs and 1,024 fields.
The helper takes an owned snapshot and computes the digest synchronously.
Malformed, absent, duplicate, conflicting and additional records return
only `{ success: false, code: "invalid_input" }`.

## Version 1 wire representation

Compute SHA-256 over the UTF-8 encoding of this JSON array. Use compact
JSON with no whitespace outside strings, a BOM or a final newline.
Numbers are exact base-10 integers in their shortest representation.
Identifiers, enums and wrapper strings are ASCII and need no escapes.
All arrays below have fixed positional meaning.

```text
[
  "opencharter.signing.review-assignments",
  1,
  [companyId, envelopeId, reviewRevisionId, reviewRevisionNumber, purpose, mode],
  routing,
  [[documentSlot, documentId, documentVersionId, pageCount], ...],
  [[serialSlot, assignmentId, role, principalId, contactVersionId,
    [formatVersion, nonce, ciphertext, tag]], ...],
  [[assignmentId, documentId, documentVersionId, access], ...],
  [[fieldSlot, fieldId, assignmentId, documentId, documentVersionId, recipientRole,
    kind, pageCount, pageNumber, x, y, width, height], ...]
]
```

Sort documents and fields by ascending numeric slot. Sort serial
assignments by ascending serial slot and parallel assignments by
ascending ASCII assignment ID. Sort grants by ASCII assignment ID,
then document ID. Common row context and fields fixed by validation
are represented by the outer context and the validated tuples. The
[T15 wrapper](decisions/0035-signing-metadata.md) uses version 1, a
12-byte nonce, 1–384 ciphertext bytes and a 16-byte tag in canonical
unpadded base64url. Commit to this exact randomized wrapper with the
opaque contact version. The encoding contains no mailbox or unsalted
mailbox hash.

## Required service checks

Before accepting the review and where applicable at an authorized
operation, resolve the current authoritative contact and key independently,
authenticate the exact T15 wrapper for its assignment, review, mode and
contact version, and check the contact against the authorized delivery
binding. The private service handles any authorized disclosure and its
audit. This helper checks wrapper structure and binds its identity.

Verify full current source eligibility and permissions for the complete
source set and recipient matrix. The T16 check rejects a privileged
classification when supplied, so use an authoritative classification
and perform the live checks in the
[grant contract](signing-grants.md#live-checks). Validate the real PDF
bytes and measured ordered set against T29 byte, page and render limits.
Apply all applicable parser agreement, normalization, physical page,
placement fit, and output checks from the [PDF contract](signing-pdf.md).

Run T79 for the complete review, including its independently stored
commitment. Enforce the recorded decision and current authority,
lifecycle, expiry, revocation, recipient verification and audit
requirements at the relevant operation. A change to any bound delivery
fact requires a fresh review and decision.

The internal module uses platform `node:crypto` and the existing
MIT-licensed Zod dependency. The code and docs are AGPL-3.0-or-later.
There are no new configuration settings or dependencies.
