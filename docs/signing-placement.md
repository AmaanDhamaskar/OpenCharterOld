# Signing field placement checks

[M4-T14](tasks/M4/M4-T14-placement-checks.md) adds an internal placement check for reviewing
and finalizing signing plans. Keep using [the draft parser](signing-plan.md) while the sender
repositions fields. Pass the complete plan to `checkFieldPlacements` in
`packages/signing/src/placement-checks.ts` before preparing an immutable review or finalizing
the plan. If the fields move, check the revised plan before preparing a new review.

The placement check first runs the bounded draft parser. It then checks every signature, initials,
date, text and checkbox rectangle together across all recipients, including serial and parallel
signers. A positive-area intersection on the same visible page of the same document returns
`{ success: false, code: "overlapping_fields" }`, including when one field entirely covers the
other. Fields may meet at edges or corners. Rectangles on different pages or different documents
can use the same coordinates. The check uses exact integer units in the draft's reviewed coordinate
system. A viewer-only secure send with no fields passes.

Failures contain only a fixed code. Draft parser failures retain their original code. Success
returns the detached plan from the parser in its original array order. The check leaves the
input untouched.

## Renderer and authority checks

Verify actual PDF page identity and physical page dimensions against the reviewed document.
Use [T85 geometry](signing-field-geometry.md) for the precise clip and whole pixel bounds.
The proposed [static mark profile](signing-marks.md) checks clear background space at plan
review, then exact fit, clipping and visible pixels for the actual preview and filled pages.
Approval, consent, source verification and current authority each require their own checks.

The internal module works in the browser, including within the sealed-mode boundary. It imports
the existing draft parser and uses the same fixed limits. No deployment configuration, dependency
or licence changes are required. The module and tests are AGPL-3.0-or-later, and the parser's
existing Zod dependency uses the MIT licence.
