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

## Member placement surface

[M4-T286](tasks/M4/M4-T286-signing-field-placement.md) mounts the editor in an
authorized browser with `mountSigningFieldPlacement(root, host)` and
`packages/signing/src/member-shell/field-placement.css`. The host provides a
connected, dedicated root, the T121 draft and bounded display labels for each
reviewed document and each signer. Use labels already approved for this member
view. Label keys follow the T121 GUID rule and are lowercased before matching.
Supply one label per reviewed document and signer. Invalid keys or duplicate
keys after normalization make placement unavailable.
Pickers and summaries show the position before each label so repeated or
clipped labels remain distinguishable. Document positions follow the pinned
document list. Signer positions follow the pinned serial or parallel route.
The signer picker marks signers with no grant for the active document. The
editor enforces that grant on add and reassignment.

The surface remembers the last requested page for each document within this
mount. It shows the reviewed upright canvas and fields in the same coordinate
frame at each page zoom. Marker outlines stay inside their rectangles, including
fields one unit wide or tall. Coincident fields report an overlap that must be
corrected before review. Select a field on the page or in the field list. Drag a
field to move it and drag the selected field's bottom-right handle to resize it.
The list, whole-number position inputs, movement buttons and undo also work
with a keyboard or touch. Inputs are left, top, width and height in 0–10,000
page units, with the origin at the upper left. Movement buttons step 100 units
and stop at the edge. Unchanged positions and assignments leave undo history
intact. Page zoom is independent of browser text size.

The trusted, same-origin member host supplies the lifecycle hooks below.

- `openPage(target, signal)` receives the exact pinned document ID, version ID
  and one-based page. Resolve it to the single authorized, already-upright page
  canvas and its reviewed visible width and height. Transfer a fresh, detached
  canvas owned by the same document. The surface detaches retired canvases and
  attempts to reset their dimensions, including for rejected and late results.
  The signal is aborted when the presentation is rejected, replaced or retired.
  If the host transfers control to an `OffscreenCanvas`, the host owns clearing
  that backing store and retiring its worker or other rendering resources on
  abort, including results that arrive after cancellation. Return null for an
  unavailable page and honor cancellation. The host verifies identity,
  permission, geometry and the authorized rendition before delivery. The editor
  checks the echoed document, version and page and uses the supplied upright
  aspect ratio.
- `authority` is a per-mount abort signal. Abort it immediately on expiry,
  permission loss, logout, navigation, a changed source, or changed reviewed
  routing or grants. `isCurrent()` is a synchronous check of the same live
  authorization and source. Use the returned retirement function on unmount.
  Full and browser-history navigation also retire the surface. A new session
  starts from the newly authorized draft. The host owns retirement of its own
  inputs, candidate copies and any pending rendition work.
- `onReview(candidate)` receives only a detached successful T121 result for
  a distinct review screen. Placement, bounds, grants, overlap and required
  signatures are checked by the editor or review preparation. The private
  review must validate the exact current measured source, fit, clipping and
  authority, and obtain the separate recorded approval before any effect.
  Draft preparation has no send, share or signature action.

The surface accepts the standard signing presentation and excludes viewer-only
secure send and sealed presentations. It performs no network requests, PDF
parsing, storage or logging. Keep the host and its source and review requests
private and no-store. Use the [same-origin member broker deployment
contract](signing-deployment.md) for any future authenticated host.

The Chromium tests use a private intercepted origin and synthetic page canvases.
They do not capture screenshots, traces or video. Before enabling an
authenticated host, qualify audited single-page delivery, exact geometry on
rotated and cropped sources, permitted accessible reading and page rendering,
maximum supported sizes, and immediate retirement on actual session, company,
source and grant changes. Verify that the separate review receives the intended
immutable source and that the handoff has no external effect.

This mount adds no deployment configuration or dependencies. The surface,
stylesheet and fixtures are AGPL-3.0-or-later.
