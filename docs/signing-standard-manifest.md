# Standard signing manifest

A private manifest commits to one complete set of checked standard PDF
candidates and the committed signature history used to build them. It gives the
sealing decision and private issuer a common digest for the exact inputs.
Version 1 accepts T79 v1 reviews with an explicit no-link or a checked
Governance consent. Version 2 accepts standard signing for either T237 Equity
grant origin. T79 review bytes and T232's synthetic export proof retain their
existing contracts.

## Preparing and checking the commitment

Open the original [T223](tasks/M4/M4-T223-signing-standard-set.md) consumer
with the same attempt and qualified runtime. Compute the manifest while that
lease is current. The helper recognizes the original checked projection and
verifies its frozen attempt and complete history. Finish the consumer
successfully before retaining a digest. An incomplete or retired consume
discards any tentative result.

Independently authenticate and load the immutable T79 review and T04 row, the
T95 send decision, the exact authority rows, the T231 checkpoint and full
journal prefix, the T116 history, the authorized freeze and service identity,
the ordered protected candidate records, the qualified certificate checkpoint,
and that selection's retained qualification record and checked report. Tie the
runtime handle to the approved private service version and supply a trusted
clock. Candidate records come from authenticated `seal-candidate` storage,
with the scope, resource, immutable ciphertext revision, frame digest, actual
plaintext PDF size and whole-file hash established during preparation or
authenticated reopen. The
helper checks the slot identities and plaintext binding against T223's
independently measured T40 coverage and checked page evidence. Every candidate
resource and ciphertext version must be distinct from all reviewed document,
source version, original input and normalized artifact identities, and from
the other candidate identities. The service authenticates the ciphertext and
its association with the exact stored revision before supplying those records.

The freeze pins the original send operation and journal count and head. T231
checks the complete prefix and each committed signature and prior consent.
The manifest requires the supplied journal as an own data property and passes
the same bounded array to T231. The manifest also matches the send row to the
exact T10 authorization event and requires it to precede those consents.
Any later journal activity stays outside this prefix. Each applicable T77, T95
and Governance authority is matched to the exact user, membership and full
microsecond version. Qualification binds
the same deployment and company as the freeze and matches the active
checkpoint's leaf and key to the checked report. Load the retained
`certificateQualification` record from independent custody for that exact
scope, checkpoint generation, checkpoint record digest and selected
certificate version. The helper matches all four fields and compares the
checked report's certificate set and report digests to that record. Derive
these expected digests from authenticated selection evidence before loading
the report. Standard preparation uses the approved private service. The
designated browser assembler belongs to sealed signing.

Generate a fresh 32-byte nonce with the platform CSPRNG in the service that
reserves the attempt. Its purpose is `standard-document-seal`. Set a deadline
within 15 minutes of reservation and within the reviewed and qualified
certificate windows. The helper checks the supplied clock before and after
computing. Durable replay prevention, nonce allocation, clock qualification
and lease management belong to the integrating service. Verification
recomputes the SHA-256 from the independently authenticated records and the
original live T223 projection, then compares it with the independently loaded
stored commitment.

## Version 1 encoding

Hash compact UTF-8 JSON with platform SHA-256. The value consists of ordered
arrays and scalars with no object keys, whitespace or terminal newline.
The first two elements are the literal `opencharter.signing.standard-manifest`
and integer `1`. JSON frames each value, including nested arrays and their
ordering. IDs are lowercase hyphenated UUIDs, digests and the nonce are exactly
64 lowercase hex digits, and numeric fields use base-10 integers. Certificate
generation and version use canonical decimal strings to preserve signed
64-bit ranges. T95 and grant instants use six fractional UTC digits. T10 event
instants keep their existing three digits.

The remaining top-level elements appear in this order.

1. Review tuple containing company, envelope, review revision ID, review
   number, T79 digest, mode, purpose and routing kind.
2. Link tuple containing `none`, or `governance-consent` followed by approval
   ID, subject ID, approval revision ID and approval revision number.
3. Send tuple containing action, operation ID, evidence ID, decision instant,
   event sequence and event digest.
4. Authority tuples in reviewer, sender, Governance reviewer and Governance
   author order. Each contains user, membership and version. The last two are
   JSON null for an unlinked review.
5. Checkpoint tuple containing count, head and pairs in signature event order.
   Each pair contains assignment, signer principal and contact version IDs,
   consent version, consent event reference and signature event reference.
   Each reference contains sequence, receipt ID, evidence ID and event instant.
6. Attempt tuple containing attempt ID, freeze operation ID, finalization
   purpose, nonce, issue time and expiry time in Unix milliseconds, and the
   service tuple `[private-service, deployment ID, service ID, service version ID]`.
7. Certificate tuple containing checkpoint generation and record digest,
   selected certificate version, leaf fingerprint, key identity digest, seal
   profile, certificate set digest and qualification report digest.
8. Slot tuples in ascending reviewed slot order. Each contains slot number,
   document ID, source version ID, normalized artifact tuple, candidate
   artifact tuple, T40 coverage tuple and ordered page tuples. A normalized
   artifact contains resource, ciphertext version and frame digest. The
   candidate adds its measured PDF byte length. Coverage contains catalog,
   field and signature object numbers, the signature and reservation spans as
   start and end pairs, the four ByteRange values, covered digest, blank
   token digest and whole-file digest. Each page contains page number, PDF
   object number, media, crop and view boxes in millionths of a point,
   rotation, pixel width and height, background and marked full-page digests
   and the sorted checked field IDs.

The helper caps the prefix at 32,768 events and the encoding at 128 KiB,
reuses T29 and T79 limits and bounds the lease to the source attempt. It
returns only the lowercase digest or a fixed denial. Keys, raw PDFs and frames,
mailboxes, IPs, field values, mark-footprint hashes and T218's internal approval
hash stay outside the encoding. Full-page and PDF digests are private evidence
and are never logged or returned from this module individually.

## Version 2 grant encoding

Open the original [T283](tasks/M4/M4-T283-signing-grant-candidates.md) consumer
with the exact authorized attempt and runtime. Load the reviewed T237
origin and an independently authenticated origin selection and coverage.
Reload the exact T04 stored commitment, full T278 journal and receipt
history, and the authenticated T249 entered-fields wrappers and their
approved envelope key. The helper recomputes T278 and T279 in the live
lease, matches the frozen origin, slots, history and journal head, and
compares the instrument field binding to the one independently checked
for the set. It matches the historical party facts checked in each
T283 phase and checks that the attempt expires within each applicable
party authority window.

Each compute and verify call resolves the
[current T276 roster](signing-grant-contacts.md#check-the-live-roster)
inside the live lease. Supply independently authenticated current party,
authority, source and contact rows from the locked attempt, and the private
T276 key resolvers for its authorized opens. Keep the locks through the live
lease and applicable private audit. Resolve the roster's UTC `asOf` instant
from the trusted clock during the call, preserving microseconds. Its Unix
millisecond projection must fall between the manifest's clock readings and
before expiry. T276 verifies the same T237 review, T04 row and selected origin
as T278 and T279, and checks the protected delivery copies against the exact
current authority and contact revisions, including the T274 holder for a
posted grant. A replacement with the same address requires a fresh review
and makes the frozen attempt ineligible.

The source reviewer, envelope reviewer and send administrator require
exact current authority records. The T95 send decision must follow
the source cutoff, and its journal event must precede the grant signers'
verification and consent events.

Use the same compact UTF-8 JSON framing, domain literal and limits as
version 1. Set the version to integer `2`. The review, send, attempt,
certificate and PDF slot tuples keep their version 1 layouts. The grant
link tuple contains the profile kind, grant link digest, party binding
digest and T279 grant instrument field binding digest, in that order.

The grant link digest is the SHA-256 of compact UTF-8 JSON of
`["opencharter.signing.standard-grant-manifest-link", 1, origin, sources, parties]`.
It commits to the full authenticated identities while keeping their
representation in the 128 KiB manifest fixed in size, including when the
OCF identifiers use their maximum multibyte lengths. Use these values in
the nested tuple.

1. The T237 origin tuple begins with the profile kind, ledger revision,
   source cutoff and source reviewer authority. For `posted-equity-grant`,
   append the issuance row ID, posting ID, transaction, security, issuer,
   stakeholder row and stakeholder IDs, and the typed packet tuple
   `[schema version, action, digest]`. For `pending-equity-grant`, append
   the logical grant ID, grant revision ID and number, transaction,
   security, issuer, stakeholder row and stakeholder IDs, and the SHA-256
   of the original native source bytes. The digest identifies the original
   source encoding before any transformation.
2. The T236 source tuples in instrument and corporate consent order.
   Each contains kind, document ID, version ID and slot. A corporate
   consent held as evidence alone uses a null slot.
3. The T236 party tuples in assignment UUID order, as documented in
   [Validate linked source and party coverage](signing-grants-handoff.md#validate-linked-source-and-party-coverage).

The party binding digest is the SHA-256 of compact UTF-8 JSON of
`["opencharter.signing.grant-candidate-parties", 1, partyFacts]`,
where each fact contains assignment ID, opaque mailbox binding ID and
authority expiry or null, in assignment UUID order. The T279 digest
commits to the exact instrument, verified receipts and entered-fields
wrappers.

The top-level authority tuple contains envelope reviewer, send
administrator and source reviewer in that order. Each checkpoint
signature tuple adds a verification reference between the consent
version and consent event reference. The verification reference contains
event sequence, verification operation ID, evidence ID and event instant.
The T279 digest also binds the exact session and receipt relationships.
The encoding contains opaque identities and digests. Protected mailbox
contents, payload wrappers, field values and keys stay in authenticated
custody. The manifest operation returns the digest or a fixed denial.

Independently recompute from private inputs in the same live lease and
compare with the independently retained v2 digest. Retain the result only
after successful consumption. The v1 and v2 compute and verify entry
points each require their respective live lease and record shape. The
grant certificate gate verifies this commitment inside the original T283
consume and creates its own checked handle. Each private grant phase
requires the separate administrator sealing decision, current party
authority and T258 certificate and supervisor controls. Keep the Vault
and Equity checks for each grant profile. See the
[grant certificate gate](signing-certificate-changes.md#grant-finalization)
and the [grant handoff](signing-grants-handoff.md#stage-and-independently-check-the-grant-pdfs).

## Authority and qualification

The administrator's later exact sealing approval, the durable authorization
for each slot, and the issuer's live certificate, grant, expiry and supervisor
checks are separate operations. A service must recheck those operations under
their own fences before accessing an issuer key, delivering assembly data or
publishing. The tests exercise synthetic service records, real T223
candidates, independent fixture render observations, checked synthetic
certificate evidence and independently assembled v1 and v2 encodings. The
grant tests use real T283 leases for both profiles. The existing T232 export
proof exercises the native issuer and PDF verifier separately.

No settings or dependencies are added. AGPL-3.0-or-later applies. See the
existing [Spleen notices](signing-marks.md) and
[signing runtime notices](signing-runtime.md#update-and-redistribution).
