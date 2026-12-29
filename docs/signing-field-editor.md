# Edit signer fields in a local draft

[M4-T121](tasks/M4/M4-T121-signing-field-editor.md) provides shared field operations in
`packages/signing/src/draft/field-editor.ts`. Open a signing draft with `openSigningFieldEditor`
using the [T16 review input shape](signing-grants.md#review-inputs). A signing draft may start
with an empty fields array or reopen with incomplete placements. The editor pins the ordered
documents and source versions, recipients, serial or parallel route, mode and explicit grants.
Use a fresh draft session if those pins change. Supply only the placement and routing metadata
of the intended draft. Field values, PDF bytes, contact details and prior approval evidence
have no place in this interface.

## Select a page and edit

Call `editor.read()` to get the current page, selected field ID, draft and local revision.
The first document's first page opens by default. Use `editor.apply(revision, command)` with
the revision displayed by the control that initiated the change. After a success, read the
new revision. Pending commands from an earlier revision or another session fail with
`stale_edit`. Rejected commands leave the current state and revision intact.

- `select-page` takes a pinned `documentId` and one-based `page`. It clears field selection.
  `select-field` takes a field ID on that page or `null` to clear selection.
- `add` takes a stable field ID, kind, signer ID and rectangle. It appends and selects the field
  on the current page. The five kinds are signature, initials, date, text and checkbox.
- `move` takes the selected field's new absolute `x` and `y`. `resize` takes the final rectangle,
  including its origin for handles that move the top or left edge. Both operate in exact
  [T02 units on the upright visible page](signing-plan.md#page-geometry). Project pointer
  coordinates into that space before issuing a command. Keyboard nudges and numeric controls
  issue the same commands with integer coordinates. An out-of-bounds rectangle is rejected.
- `reassign` changes the selected field's signer when the target has an explicit grant for
  the pinned document version. Move, resize and reassign preserve ID and field order.
- `remove` deletes the selected field. `undo` restores the prior field edit and its page and
  selection. The editor keeps the last 20 field edits locally.

## Prepare a candidate

A draft may have unfinished signatures and overlapping fields. Call
`editor.prepareReview(revision)` to run the complete T02 plan, T14 overlap and T16 document
grant checks together. Fields that touch at an edge can pass. A positive-area overlap or a
missing signature blocks the candidate until corrected. A success returns a detached candidate
with the pinned grants and document versions. Reads also return detached data. Failures
provide a fixed code without submitted data.

The initial sealed profile requires full preview-and-download access for each signer on every
document. Use the editor within the authorized browser for sealed signing. Standard viewer-only
secure send uses the T16 check directly with an empty fields array.

Measured PDF identity, fit and clipping, the current source permissions and recipient
eligibility, immutable review, authorization and approval are downstream requirements.
Each changed draft needs its own review and decision before dispatch. This editor only keeps
local metadata and performs no persistence, network requests or delivery.

The editor uses the existing T02 bounds and requires no deployment configuration.
The source and tests are AGPL-3.0-or-later and use the existing MIT-licensed Zod dependency.
This task adds no dependencies.
