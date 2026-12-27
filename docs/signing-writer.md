# Static PDF writer qualification

[M4-T53](tasks/M4/M4-T53-pdf-writer-qualification.md) qualifies the exact
[ADR 0028](decisions/0028-signing-pdf-tools.md) authoring package, `@cantoo/pdf-lib@2.11.0`,
as a development dependency of `@opencharter/signing`. Run the qualification on the
repository's Node 24 runtime with `pnpm install --frozen-lockfile` and
`pnpm exec vitest run packages/signing/src/pdf/writer-qualification.test.ts`.
It uses generated inputs and in-memory output, with no external services or configuration.

The published ESM entry fails to load on Node 24.23.0 because it imports bundled
font-metric JSON without the required `type: "json"` attribute. The fixture opens
the same release's published CommonJS entry through `node:module`'s
`createRequire`. This qualifies the CommonJS entry on Node 24. Production entry
point selection and browser bundling still require qualification.

## APIs and serialized output

- Start with `PDFDocument.create({ updateMetadata: false })`. Use `addPage` and
  `insertPage` to create two synthetic pages with different media boxes. Both pages
  paint the same opaque RGB image by calling `embedPng` and `PDFPage.drawImage` with
  explicit placement. The first page also receives a short uncompressed content
  stream through `PDFContext.stream`, `PDFContext.register` and
  `PDFPageLeaf.addContentStream`.
- Set fixed UTC values through `setCreationDate` and `setModificationDate`. Save
  using `PDFDocument.save` with `useObjectStreams: false`, `addDefaultPage: false`
  and `updateFieldAppearances: false`. The fixture yields PDF 1.7 with a single
  classic cross-reference table, generation-zero objects and direct stream lengths.
  Its information dictionary contains only the two synthetic dates. The catalog
  has no metadata stream and the trailer has no file identifier.
- Reopen the bytes with the independent [T39 layout reader](signing-pdf-layout.md).
  Resolve the catalog's page tree and verify the two actual page references in
  `/Kids` order, which deliberately differs from object number order. Follow
  each page's `/Contents` and `/Resources` to check the exact payload spans,
  drawing transforms, named `Do` calls and shared image reference. Inflate only the
  tiny fixture's bounded streams and compare the image's RGB bytes.
- Build the same document twice and compare the complete byte arrays. Real
  authoring will need to define fixed or omitted metadata and keep the page,
  resource and object insertion order, image encoding, writer version and save
  options stable. This test establishes repeatability for its controlled Node
  inputs. Seal preparation must freeze and verify the exact saved bytes.

[Tagged document API](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/api/PDFDocument.ts) ·
[Tagged page API](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/api/PDFPage.ts) ·
[Tagged low-level context](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/PDFContext.ts)

## Dependency and notices

The maintained Cantoo fork publishes the selected version under its
[`v2.11.0` source tag](https://github.com/cantoo-scribe/pdf-lib/tree/v2.11.0) and
[exact npm release](https://www.npmjs.com/package/@cantoo/pdf-lib/v/2.11.0).
pnpm 12.25.1 resolved the pin with the existing release-age policy. The registry
SHA-512 integrity matched the lockfile and the archive bytes for each package
below. The public npm advisory check returned no entries for the resolved versions.
The manifests declare no `preinstall`, `install` or `postinstall` hooks.

- `@cantoo/pdf-lib@2.11.0`, `culori@4.0.2`, `fflate@0.8.4`,
  `html-entities@2.6.2` and `node-html-better-parser@1.5.9` declare MIT.
- The existing `tslib@2.9.1` declares 0BSD.
- `culori` declares Node `^12.20.0 || ^14.13.1 || >=16.0.0`. The other listed
  manifests omit `engines.node`. Node 24.23.0 is the hosted qualification runtime.

Retain the npm archive licence files if redistributing these packages, including
Culori's OKHSL notice and the writer's bundled MIT notices for
[UPNG](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/packages/upng/LICENSE)
and [standard font tooling](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/packages/standard-fonts/LICENSE.md).
The writer also ships Adobe Core 14 AFM source metrics and derived compressed
metrics. Preserve the Adobe copyright notices and accompanying
[MustRead.html](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/packages/standard-fonts/font_metrics/MustRead.html)
and identify modified metrics when redistributing them. Preserve the notices on
the bundled [encoding tables](https://github.com/cantoo-scribe/pdf-lib/tree/v2.11.0/src/packages/standard-fonts/encoding_metrics),
including the Unicode notices on Symbol and Zapf Dingbats.

## Before integration

Qualify the sealed browser build on the supported interactive browsers and the
standard writer job under the deployment's offline, bounded sandbox. Exercise
resource admission, render agreement, final size limits, and the independent
PDFBox pass with the exact production output. Keep uploads in the separate source
inspection and rendering path. Give the writer newly owned page data and marks.
This qualification installs tooling for tests only.
