# 0056 Fix the signing PDF raster background profile

| Field      | Value                                                                        |
| ---------- | ---------------------------------------------------------------------------- |
| Status     | proposed                                                                     |
| Date       | 2026-12-27                                                                   |
| Decided by | Orchestrator after [M4-T83 review](../reviews/tasks/M4-T83.md)               |
| Task       | [M4-T83](../tasks/M4/M4-T83-pdf-normalized-background.md)                    |
| Related    | [ADR 0043](0043-pdf-page-geometry.md), [ADR 0028](0028-signing-pdf-tools.md) |

## Context

The administrator reviews an upright rendition of each selected PDF and
signers later see the filled candidate. Both stages need identical physical
page geometry and a deterministic background from the checked renderer
pixels. Source PDF objects stay within the isolated admission and rendering
path.

## Decision

- Use one fresh flat PDF document per T61 slot and exactly one opaque RGB8
  image per page. The T53 writer encodes images with the pinned zlib
  encoder. Use fixed page-local resource names and drawing instructions,
  direct stream lengths and omitted metadata and file identifiers.
- Anchor each top-down raster at the top left with two pixels per point.
  Use the exact upright MediaBox and CropBox from T48, and clip any fractional
  raster excess at the bottom and right edges.
- Verify the observed page and bounded work before raster allocation and
  again at handoff. Require one whole, fixed backing buffer and transfer
  ownership before writing. Check cumulative encoded bytes and the end of
  the ordered sequence before yielding the writer document.

## Consequences

The [background profile](../signing-background.md) defines the resource,
ownership and work contract. The next stage measures the exact classic
serialization before allocating it and independently reopens the finished
bytes. Qualify the production renderer, worker isolation and sealed browser
runtime before activation. Existing settings, dependencies and notices
apply.

## Alternatives considered

Fitting an image to the exact page box changes the scale of every pixel
when a fractional edge rounds up. Reusing source PDF resources would carry
source objects across the renderer boundary. A fixed scale, explicit clip
and fresh page tree preserve the reviewed geometry with a closed set of
writer objects.
