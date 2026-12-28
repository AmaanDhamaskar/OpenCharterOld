# Completed signing fields

[M4-T17](tasks/M4/M4-T17-field-submissions.md) adds the internal
`validateFieldSubmission(reviewed, assigned, input)` helper. It checks a draft
of all entries for one signer in serial or parallel routing. The same helper
works in standard mode and in the authorized sealed browser.

## Binding the draft to the review

- Resolve `reviewed` from the trusted immutable review. Pass its `companyId`,
  `envelopeId`, `reviewRevisionId` and exact reviewed `plan`. The helper runs
  the [placement check](signing-placement.md) on the whole plan.
- Resolve `assigned` independently from the verified signer assignment for
  that review. Pass the same three scope IDs and the assignment GUID as
  `recipientId`, matching the plan's recipient ID.
- Pass decoded input data with those four IDs and an `entries` array. Each
  entry has exactly `fieldId`, `kind` and `value`. The submitted IDs must
  match the trusted scope. All GUIDs use the plan's lowercase canonical
  form after validation. Enforce the appropriate byte limit before decoding
  or buffering input.

Every reviewed field assigned to the signer must appear once, including
fields across different PDFs. Each entry's kind must match the reviewed
field. Secure send denies submissions. Success returns a detached, frozen
draft with the trusted scope and entries in reviewed field order. Edits to
the reviewed plan or assignment require a new immutable review and a draft
for that exact scope. Failures return fixed codes without input values,
identifiers or diagnostics.

## Value rules

| Field | Entry value |
| --- | --- |
| `signature` | A typed signature of 1–128 UTF-16 code units. |
| `initials` | Entered initials of 1–16 UTF-16 code units. |
| `date` | A Gregorian civil date in exact `YYYY-MM-DD` form, with year `0001`–`9999` and valid leap days. |
| `text` | Text of 1–1,024 UTF-16 code units. |
| `checkbox` | An explicit Boolean. `false` supplies a complete unchecked entry. |

String marks are single-line and must contain non-whitespace text. The
validator rejects Unicode control and format characters, line and paragraph
separators, unpaired surrogates and default-ignorable characters. Accepted
strings retain their exact spelling, spaces and Unicode sequence. Handle
them as data in displays and drawing operations. The array is bounded to
1,024 entries.

The entered date supplies visible field content. The signing service
records the trusted signing instant independently. A checkbox supplies a
field mark. Electronic consent and confirmation of the specific completed
draft each require a separate verified action. Current authority, document
grants, revocation, expiry and ordered-stage eligibility remain checks for
the recipient operation. [Signing authority](signing.md#review-through-export)

## Rendering and deployment

Before confirmation, apply the proposed [static mark profile](signing-marks.md)
to the current T17 draft and the exact reviewed rendition. Its repertoire and
fit checks determine what can be rendered. Show the checked marked pages and
the same draft's accessible values. Invalidate that display on an edit and
require a fresh checked display before enabling individual confirmation.
Recheck the committed marks at finalization. Apply the PDF and serialized
payload limits. Keep sealed plaintext in the authorized browser and keep
field values out of logs.
[PDF preparation](signing-pdf.md#prepare-the-document-that-people-will-review)

The limits are fixed. The helper uses the existing MIT-licensed Zod
dependency. The module and tests are AGPL-3.0-or-later. This task adds no
dependencies or deployment settings.
