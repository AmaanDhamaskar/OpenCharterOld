# 0043 Fix raster scale and cumulative work for signing PDFs

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T48 review](../reviews/tasks/M4-T48.md) |
| Task | [M4-T48](../tasks/M4/M4-T48-pdf-page-geometry.md) |
| Related | [ADR 0028](0028-signing-pdf-tools.md), [T29 limits](../signing-limits.md) |

## Context

Standard signing uses Poppler and sealed signing uses PDF.js. Both need the
same upright physical page and a predictable pixel surface after applying
the effective page boxes and rotation. Per-page caps allow substantial
aggregate work across an ordered set.

## Decision

- Use the intersection of the effective CropBox and MediaBox. Parse source
  coordinates in exact millionths of a point with an absolute value limit
  of 32,768 points. Restrict explicit rotations to integer multiples of
  90 degrees with an absolute value limit of 3,600 degrees.
- Use a fixed scale of two pixels per point (144 DPI) on both paths. Round
  each upright extent up to a whole pixel after clipping and rotation.
  Use the exact clipped extent for the physical page size and keep any
  subpixel padding outside the visible rectangle.
- Apply the T29 maximum of 4,096 pixels per side and 16,000,000 pixels per
  page to the predicted surface. Count each page's rounded area once
  toward 128,000,000 pixels per document and 256,000,000 per ordered set.
  The limits allow eight maximum-area pages per document and sixteen
  across a set. Smaller pages spend less of the budget. Complete the set
  projection before any raster allocation.
- Require exact agreement with independently measured renderer geometry.
  Cover each page's identity, visible bounds, orientation and output size.
  Qualify the isolated adapters and use separate runtime limits for actual
  render operations, scratch and elapsed time.

## Consequences

Standard and sealed review use one coordinate and workload policy. Inputs
outside the precision, dimensional or work limits need a source prepared
within the profile. The adapter must reject mismatches in effective geometry.
See the [geometry contract](../signing-pdf-geometry.md) for the transform,
comparison and field placement requirements. Runtime qualification is needed
before deploying either rasterizer for signing. The proposal adds zero settings
or dependencies.

## Alternatives considered

Renderer defaults and fit-to-size scaling can select different resolutions
for the same source. Rounding each source edge separately would also let the
offset affect the raster size. A fixed scale and rounded clipped extent keep
size tied to the reviewed page.
