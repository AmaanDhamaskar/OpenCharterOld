# Match a completed PDF to its authorized issuance

The internal PDF evidence comparator matches one completed artifact to the
exact slot requested by an authorized export. It takes four independent
inputs under [ADR 0028](decisions/0028-signing-pdf-tools.md) and
[ADR 0033](decisions/0033-sealed-finalization.md).

| Input | Provenance and bindings |
| --- | --- |
| Export selection | The authenticated selection for the request. It names the company, envelope, immutable review, finalization, one-based document slot, document and source version, manifest commitment, seal profile, historically pinned leaf and released artifact version. |
| Issuance receipt | The signing service's authenticated projection of the immutable issuance record for the same slot, manifest, profile and leaf. It supplies the covered-byte and serialized-token SHA-256 values committed by the issuer. |
| Completion projection | The authenticated projection of the committed completion record for the same slot, manifest, profile and leaf. It names the released artifact version and independently records the whole-file SHA-256. |
| Verified local facts | The version actually retrieved under the authorized request, the verified seal profile and leaf fingerprint, and the covered-byte, token and whole-file SHA-256 values measured over the same local file. |

All four projections identify the mode. For sealed exports the selection and
completion also name the issuance receipt, exact ciphertext version, resource
ID, numeric revision and `final-output` purpose. The receipt names its own
identifier. The local facts must carry the observed ciphertext version and the
actual context successfully used to open that version. That context includes
the company, envelope, review and numeric revision, finalization, document and
slot, source version, purpose, resource and receipt. The manifest is checked
against the authenticated records that bind it to the sealed resource.
The issuer receipt can be committed before publication. The completion
projection binds that receipt to the released artifact and ciphertext.

## Before comparison

1. Recheck live company, envelope, document and purpose grants. Require the
   recorded administrator request or verified recipient scope and commit
   the sensitive export audit before releasing the published artifact or
   scoped evidence. Take the selection and projections from the authorized
   records over authenticated transport. Preserve their provenance across
   the local verification handoff.
2. Fetch and verify the exact immutable artifact version. For sealed data,
   resolve and verify the exact ciphertext version, then authenticate and
   decrypt it locally with the independently authorized
   [final-output context](signing-pdf.md#authenticated-artifact-contexts).
   Report the version observed at retrieval and the context used during
   authenticated open.
3. In the qualified isolation boundary, verify full current-file coverage
   with the constrained layout reader and the required independent layout
   and CMS checks. Verify canonical DER and padding, detached CMS integrity,
   the signed attributes and the binding to the selected leaf. Measure that
   leaf's DER SHA-256 fingerprint. Use the three
   [coverage measurements](signing-pdf-coverage.md) over the same file.
   The token hash covers the exact serialized `/Contents` including both
   delimiters and all padding. The covered-byte hash covers the two
   validated intervals in order. The whole-file hash covers every byte.

Use plain data records at the handoff. The comparator validates closed,
fixed-size projections with canonical lowercase GUIDs and SHA-256 values,
then compares immutable scalar snapshots. A successful comparison reports
the issuance binding and whole-file match. Missing, malformed or mismatched
evidence returns the same fixed `verification_failed` error. In sealed mode
an uploader supplies the ciphertext and reported whole-file hash. Even when
that hash matches, the independently committed token and covered-byte
digests and the historical leaf pin must all match. Only authenticated
record provenance establishes that the receipt belongs to the request.

PDF and CMS integrity, issuance binding, whole-file match and offline
certificate trust are separate results. Apply an explicit offline trust
policy with suitable roots or an out-of-band pin, key usage, validity and
applicable revocation evidence. Use the issuance's historical leaf
fingerprint after rotation. A standalone offline integrity or trust result
cannot establish the authorized slot or replace the authenticated records.

This comparison adds no runtime configuration, dependencies or licence
changes. The tests use the same frozen synthetic candidate for two distinct
tokens per mode and read both completed files through the coverage helper.
The independent reader and certificate verifier must be qualified when
integrating this comparator into an export path.
