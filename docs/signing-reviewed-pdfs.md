# Private storage for reviewed PDFs

Each immutable slot in a [reviewed document set](signing-resources.md#documents-and-recipient-grants)
has two separate artifacts in `opencharter_private.signing_reviewed_pdfs`.
The original is the exact reviewed source. The rendition is the exact
normalized PDF selected for review. Both rows bind the tenant, envelope,
envelope purpose and mode, review GUID and number, document, source
version and one-based slot. A new review uses new artifacts. An exact
retry resolves the committed identities under the same locks. Both
resource and ciphertext version IDs are unique within the company and
stay reserved in history.

| Mode | Original purpose | Rendition purpose | Stored frame |
| --- | --- | --- | --- |
| Standard signing or secure send | `input-pdf` | `normalized-pdf` | [T70 format 1](decisions/0049-standard-pdf-storage-frame.md) |
| Sealed signing | `document` | `normalized-pdf` | [T69 profile 2](decisions/0048-sealed-pdf-storage-frame.md) |

Standard rows reference the envelope's exact immutable key revision.
Sealed originals bind the opaque upload ID. Sealed rows carry ciphertext
and its artifact identities without server key material. The rows
contain no plaintext PDF data, filenames, plaintext digests or public
storage locations. The private table and its functions revoke access
from browsers and the shared worker role. All four RLS policies deny
direct access. History guards reject modification and removal.

The row checks the mode-specific frame marker and version, nonempty
bounded ciphertext and SHA-256 over every stored frame byte. The fixed
33-byte frame overhead covers the marker, version, nonce and authentication
tag. Keep frame digests private and separate from plaintext PDF, seal
coverage and issuance token digests. Apply the frame budget before
buffering the encrypted input. The signing service resolves the trusted
expected resource and ciphertext version IDs and pins the expected frame
digest independently of downloaded bytes.

## Private writes and logging

The privileged SQL insert validates required columns, identities, context
and framing before PostgreSQL can report a failing row. Invalid rows
return fixed validation messages and SQLSTATE `23502` or `23514`,
with no frame bytes or digest in the error detail. ACL and RLS denials
continue to apply to browser and worker roles.

Use typed bind parameters for private inserts, including the frame and
digest. Keep payload values out of SQL text. For database connections
that handle these artifacts, set `log_parameter_max_length = 0` and
`log_parameter_max_length_on_error = 0`. Use `log_error_verbosity = terse`
for server logs to omit detail and context. Keep values out of database
audit and query-plan logging, proxy logs, client error reporting and
application traces. PostgreSQL can log statement text independently of
its error detail and parameter settings.

Follow [decision 0058](decisions/0058-signing-sql-privacy.md) for the complete
physical-session profile, pre-entry diagnostics and commit safeguards.
Qualify those controls on the [private signing transport](signing-service.md#database-functions-and-physical-sessions)
before enabling writes.

## Required check before use

Run the following inside the authorized service transaction at Read
Committed. The service must resolve all argument values from trusted
review and authority records.

1. Lock the company row with `SELECT ... FOR UPDATE` in its own
   statement. Run protected lookups in subsequent statements so they see
   commits made while the lock was being acquired.
2. Lock all applicable live membership rows with `FOR SHARE OF m` on the
   membership alias, in grant ID order. Include the authenticated caller
   and each grant the operation relies on, such as the reviewer,
   consent author or approved send decision's administrator. In separate
   statements compare the company, user, exact grant ID, full
   microsecond `updated_at` version, role and workspace scopes against
   the locked rows. Verify that those scopes authorize the requested
   operation and source access. A same-role, same-scope edit still
   invalidates the previous version. Hold the locks through the state
   change or protected access audit commit. Retry contention with fresh
   checks. [T51 lock order](signing-contact-history.md#transaction-contract-for-the-signing-service)
3. Call `opencharter_private.check_signing_reviewed_pdf_set` for the exact
   company, envelope, review GUID and number, purpose and mode after
   constructing the complete review or before using one. Supply the
   independently approved document count, the exact expected consent
   revision for a Governance consent and one exact `public.memberships`
   snapshot per applicable grant ID. Supply a null consent revision for
   a review independently known to have no Governance link. The helper
   locks and rechecks the supplied membership snapshots and exact
   review, then checks the complete set in later statements. Treat a
   false result or an error as failure. Partial pairs have no valid use.
4. The check requires 1–8 consecutive slots in the expected order with a
   distinct source version in each and both artifacts present. The
   declared pages must fit the [T29 limits](signing-limits.md) of 128 per
   slot and 200 total. For each stage, sum the actual frame lengths less
   33 bytes per frame. Require at most 32 MiB for the originals and
   independently at most 32 MiB for the normalized PDFs. The row
   ceilings are 8 MiB per original, 24 MiB per standard rendition and
   16 MiB per sealed rendition. Recompute and match each stored complete
   frame digest before use.
5. A Governance review must already have its exact [T56 link](signing-consent-links.md)
   by the time the check runs. The artifact rows may be attached before
   the link during review construction. The check requires both the
   stored author and reviewer grant versions, matches the complete
   [T65 source set](signing-consent-requirements.md#exact-source-bindings)
   by exact document and source version, and compares every sealed original's
   upload ID, ciphertext version ID and entire-frame digest with the
   immutable T65 binding. T65's source positions do not specify signing
   order. Separately recheck the current link, consent commitment and
   source eligibility for live operations.

The complete-set check establishes stored identity and completeness.
It does not grant permission to open or release a PDF. Independently
verify the current review and applicable human decision, workspace and
recipient grants, source eligibility, revocation and expiry for the
operation. Match the ciphertext version and trusted expected digest
before calling the authenticated opener. Use the authorized envelope
key revision and [standard payload context](signing-payloads.md#private-pdf-storage-frame)
for standard content. In sealed mode the authorized browser uses the
[exact T20 context](signing-sealed-resources.md#private-storage-frame)
and its independently supplied key parameters. The server can measure
sealed ciphertext without being able to authenticate or open the
plaintext. The authorized processing lane must verify the opened bytes
and actual page counts under T29 and apply the applicable PDF validation
and audited access rules.

This migration adds no settings, dependencies or licence changes. It
uses PostgreSQL SHA-256 and the existing AGPL-3.0-or-later licence.
The database suite uses synthetic frames and independent fixture
rollback in isolated Supabase.
