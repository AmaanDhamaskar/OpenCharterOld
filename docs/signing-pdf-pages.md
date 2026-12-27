# Ordered PDF pages and inherited values

[ADR 0028](decisions/0028-signing-pdf-tools.md) and the
[PDF signing contract](signing-pdf.md) require both signing paths to inspect the same
static profile. In the isolated job, pass a fresh
[single-revision layout](signing-pdf-layout.md) to the internal `readPdfPages(layout)`
helper. Keep the validated layout and its value spans associated with the original
reader snapshot.

## Supported page tree

- The catalog's `/Pages` is a generation-zero reference to a non-stream `/Pages`
  dictionary. The root has no `/Parent`. Every other node has an exact
  generation-zero `/Parent` reference to its containing node.
- Each `/Pages` has a nonempty direct `/Kids` array of generation-zero references
  to non-stream dictionaries explicitly typed `/Page` or `/Pages`. Its direct
  positive integer `/Count` equals the number of descendant leaves. A `/Page`
  has neither `/Kids` nor `/Count`.
- Visit each node once from the root in `/Kids` order. Reject repeated references,
  cycles, conflicting parents, and references to aliases in place of dictionaries.
  Reject serialized dictionaries explicitly typed `/Page` or `/Pages` outside
  the tree, including inline dictionaries and streams. Reject standalone indirect
  objects whose value aliases a tree node. The scan follows direct dictionary and
  array contents within the layout reader's existing value and nesting limits.
- Permit up to 32 tree levels including the root, 1,024 tree nodes including branches,
  and the [T29 limit](signing-limits.md) of 128 leaves per document. Check the immediate
  expansion and projected descendant count before visiting children. Bound node
  visits and check the actual page limit before appending. Apply T29's 200-page set
  limit separately across the ordered documents.

The result contains one entry per leaf in the order in which it will be reviewed.
The array index plus one is its page number. Each entry carries the indirect object
number and generation zero. `mediaBox`, `cropBox`, `rotate` and `resources` come
from the closest defining node starting at the leaf. An override replaces the whole
inherited value. Preserve the original parsed value or single generation-zero reference,
including its byte span. An effective `/MediaBox` is required. Omitted optional
values stay undefined. Reject explicit null and references to null or to another
reference in the inheritable entries. A leaf may omit `/UserUnit` or declare it
as the direct integer `1`. Branches omit `/UserUnit`.

## Checks before rendering

Use the measured page count for ordered set admission and compare page identities,
order and count with the independently configured renderer. Resolve and validate the
selected boxes and rotation, compute normalized geometry and apply the pixel and
cumulative render limits before allocating surfaces. Complete source admission,
including stream and resource bounds, active-content exclusions and the supported
drawing profile. Verify that the renderer uses the selected resources when ancestors
and leaves both specify them. The page tree pass leaves geometry, defaulting, resource
resolution and renderer qualification to these later checks. Run the checks within the
standard worker sandbox or sealed browser worker as applicable.

Malformed and unsupported trees fail with `invalid_pdf_page_tree`. Tree depth,
work or page ceilings fail with `pdf_page_tree_limit`. Failure messages contain
only the fixed code. This change adds no deployment configuration or dependencies.
The module and tests use the repository's AGPL-3.0-or-later licence.
