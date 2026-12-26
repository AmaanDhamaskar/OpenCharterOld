# Signing envelope plans

[M4-T02](tasks/M4/M4-T02-envelope-plan.md) defines the internal draft contract for signing and
secure send. Pass decoded JSON data to `parseEnvelopePlan` in `packages/signing/src/envelope-plan.ts`.
On success the parser returns a detached plan and preserves the input array order. On failure it
returns a fixed code for the category of failure. The result contains no submitted IDs, unknown
keys, field values or Zod diagnostics on failure.

## Documents, recipients and fields

- A plan contains 1–32 PDF document references, each with a declared page count of 1–10,000, and
  1–64 recipients. Supply page counts and stable opaque IDs from the draft's trusted document and
  recipient records. The parser checks declared metadata and references within the draft.
- Document, recipient and field IDs use 36-character GUID strings and are unique within their
  respective collections. The parser canonicalizes each ID and reference to lowercase before
  checking equality.
- A `signing` plan has signer recipients and up to 1,024 fields. The five field kinds are
  `signature`, `initials`, `date`, `text` and `checkbox`. Every field names one signer, one document
  and a valid page in that document. Every signer must have a `signature` field. A repeated
  assignment of the same kind to the same signer, document, page and rectangle is a duplicate
  even when the field IDs differ.
- Serial routing lists each recipient ID exactly once in signing order. Parallel routing has
  only its kind. The recipients array is independent of signing order.
- A `secure-send` plan has viewer recipients, parallel routing and an empty fields array.

## Page geometry

Pages use one-based numbering in their PDF's page order. Coordinates describe the visible page
after applying the PDF's intrinsic page rotation to its CropBox (or MediaBox when no CropBox is
specified). Place the origin at the top-left of that visible page with x increasing right and y
increasing down. Map any viewer zoom or temporary display rotation back to that coordinate frame
before assigning a rectangle.

Each axis spans 0–10,000 integer units. The origin of a rectangle is `(x, y)`, and its positive
integer `width` and `height` are measured on their respective axes. Both far edges must be at or
below 10,000. Render by scaling horizontal units by the visible page width and vertical units by the
visible page height, then dividing by 10,000.

## Boundaries and configuration

A valid plan describes a draft. Approval, consent, recipient identity verification, source PDF
verification and dispatch require their own downstream checks. All objects use a closed schema
with room only for opaque references, routing and placement. Keep names, email addresses, PDF bytes
and field values outside this plan.

Limits are fixed in the validator and require no deployment configuration. The package uses its
existing Zod dependency under the MIT license. This task adds no dependencies.
