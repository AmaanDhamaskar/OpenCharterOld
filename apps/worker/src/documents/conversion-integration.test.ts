import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  docx,
  docxWithImage,
  jpeg,
  pdf,
  png,
  pptx,
  relationships,
  xlsx,
  zip,
} from "./conversion-fixtures.ts";
import {
  convertDocument,
  DocumentConversionError,
  inspectDocument,
} from "./conversion.ts";
import { runSandboxedPython } from "./sandbox-process.ts";
import * as sandbox from "./sandbox.ts";

const screen = [
  { page: 1, text: "Fictional agreement\n\n" },
  { page: 2, text: "Second fictional page\n\n" },
];
const onePixel = deflateSync(Buffer.of(0, 84));
const grayAlphaPixel = deflateSync(Buffer.of(0, 84, 255));
const rgbPixel = deflateSync(Buffer.of(0, 84, 147, 200));
const palette = Buffer.of(84, 10, 190, 200, 147, 30);
const documentXml =
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Fictional café</w:t></w:r></w:p></w:body></w:document>';

describe.skipIf(process.env.OPENCHARTER_CONVERSION_INTEGRATION !== "1")(
  "real isolated parser and converters",
  () => {
    it("inspects and extracts ordered PDF pages with the sample blank Office setting", async () => {
      const source = pdf(["Fictional agreement", "Second fictional page"], {
        signature: true,
      });
      const original = Buffer.from(source);
      vi.stubEnv("OPENCHARTER_CONVERTER_LIBREOFFICE", "");
      try {
        await expect(inspectDocument(source)).resolves.toEqual({
          status: "supported",
          format: "pdf",
          mediaType: "application/pdf",
        });
        await expect(convertDocument(source)).resolves.toEqual({
          status: "text",
          format: "pdf",
          pages: screen,
          canonicalPdf: undefined,
        });
      } finally {
        vi.unstubAllEnvs();
      }
      expect(source.equals(original)).toBe(true);
    }, 45_000);

    it("cancels a pending real sandbox launch through the converter API", async () => {
      const controller = new AbortController();
      const result = convertDocument(
        pdf(["Fictional agreement"]),
        controller.signal,
      );
      controller.abort(new Error("fictional abort reason"));
      await expect(result).rejects.toEqual(new DocumentConversionError());
    }, 10_000);

    it("marks the real image-only PDF scanned and keeps its page number", async () => {
      await expect(
        convertDocument(pdf([""], { image: true })),
      ).resolves.toEqual({
        status: "scanned",
        format: "pdf",
        pages: [{ page: 1, text: "" }],
        canonicalPdf: undefined,
      });
    }, 25_000);

    it.each([
      ["docx", docx(), screen],
      ["pptx", pptx(), [{ page: 1, text: "Fictional slides\n\n" }]],
    ] as const)(
      "checks and converts real %s content",
      async (format, source, pages) => {
        // Inspection uses the package parser alone, even with no mounted Office binary.
        vi.stubEnv("OPENCHARTER_CONVERTER_LIBREOFFICE", undefined);
        try {
          await expect(inspectDocument(source)).resolves.toMatchObject({
            status: "supported",
            format,
          });
        } finally {
          vi.unstubAllEnvs();
        }
        const converted = await convertDocument(source);
        expect(converted).toMatchObject({ status: "text", format, pages });
        if (!("canonicalPdf" in converted) || !converted.canonicalPdf) {
          throw new Error("Missing Office PDF derivative");
        }
        expect(converted.canonicalPdf.subarray(0, 5).toString()).toBe("%PDF-");
        await expect(
          convertDocument(converted.canonicalPdf),
        ).resolves.toMatchObject({
          status: "text",
          format: "pdf",
          pages,
        });
      },
      65_000,
    );

    it.each(["signed", "unsigned"] as const)(
      "accepts Office ZIP entries with matching %s data descriptors",
      async (descriptor) => {
        await expect(
          inspectDocument(docx(undefined, "", [], descriptor)),
        ).resolves.toMatchObject({ status: "supported", format: "docx" });
      },
      25_000,
    );

    it.each([
      ["version", 4],
      ["flags", 6],
      ["compression method", 8],
      ["timestamp", 10],
      ["CRC", 14],
      ["compressed size", 18],
      ["expanded size", 22],
    ] as const)(
      "denies a ZIP local %s that differs from the central record",
      async (_, offset) => {
        const source = docx();
        source.writeUInt8(source.readUInt8(offset) ^ 1, offset);
        await expect(inspectDocument(source)).resolves.toEqual({
          status: "invalid",
        });
        await expect(convertDocument(source)).resolves.toEqual({
          status: "invalid",
        });
      },
      45_000,
    );

    it.each([
      ["inspection", inspectDocument],
      ["conversion", convertDocument],
    ] as const)(
      "denies a ZIP requiring an unsupported extraction version during %s",
      async (_, operation) => {
        const source = docx();
        const directory = source.readUInt32LE(source.length - 6);
        source.writeUInt16LE(255, 4);
        source.writeUInt16LE(255, directory + 6);
        await expect(operation(source)).resolves.toEqual({ status: "invalid" });
      },
      25_000,
    );

    it("denies a data descriptor that differs from the central record", async () => {
      const source = docx(undefined, "", [], "signed");
      const directory = source.readUInt32LE(source.length - 6);
      const firstEntrySize = source.readUInt32LE(directory + 20);
      const descriptor = 30 + source.readUInt16LE(26) + firstEntrySize;
      source.writeUInt8(source.readUInt8(descriptor + 4) ^ 1, descriptor + 4);
      await expect(inspectDocument(source)).resolves.toEqual({
        status: "invalid",
      });
      await expect(convertDocument(source)).resolves.toEqual({
        status: "invalid",
      });
    }, 45_000);

    it.each([
      ["PNG", "png", png()],
      ["Adam7 PNG", "png", png(1, 1, onePixel, { interlace: 1 })],
      [
        "one-bit indexed PNG with two palette entries",
        "png",
        png(1, 1, onePixel, { colorType: 3, depth: 1, palette }),
      ],
      [
        "truecolor PNG with an optional palette",
        "png",
        png(1, 1, rgbPixel, { colorType: 2, palette }),
      ],
      [
        "grayscale PNG with alpha",
        "png",
        png(1, 1, grayAlphaPixel, { colorType: 4 }),
      ],
      ["JPEG", "jpeg", jpeg],
    ] as const)(
      "checks and converts a real DOCX with a %s image",
      async (_, format, data) => {
        const source = docxWithImage(format, data);
        await expect(inspectDocument(source)).resolves.toMatchObject({
          status: "supported",
          format: "docx",
        });
        const converted = await convertDocument(source);
        expect(converted).toMatchObject({
          status: "text",
          format: "docx",
          pages: screen.slice(0, 1),
        });
        if (!("canonicalPdf" in converted) || !converted.canonicalPdf) {
          throw new Error("Missing Office PDF derivative");
        }
        expect(converted.canonicalPdf.toString("latin1")).toMatch(
          /\/Subtype\s*\/Image\b/u,
        );
      },
      45_000,
    );

    it.each([
      ["no declaration", ""],
      ["a BOM and no declaration", "\uFEFF"],
      ["a declaration without an encoding", '<?xml version="1.0"?>'],
      [
        "a UTF-8 declaration with a BOM",
        "\uFEFF<?xml version='1.0'\r\nencoding = 'uTf-8' standalone='yes'?>",
      ],
    ])(
      "checks and converts real UTF-8 Office XML with %s",
      async (_, prefix) => {
        const source = docx(prefix + documentXml);
        await expect(inspectDocument(source)).resolves.toMatchObject({
          status: "supported",
          format: "docx",
        });
        await expect(convertDocument(source)).resolves.toMatchObject({
          status: "text",
          format: "docx",
          pages: [{ page: 1, text: "Fictional café\n\n" }],
        });
      },
      45_000,
    );

    it.each([
      ["HTML", Buffer.from("<html><p>Fictional</p></html>"), "unsupported"],
      ["plain ZIP", zip([["notes.txt", "fictional notes"]]), "unsupported"],
      ["broken OOXML", docx("<broken"), "invalid"],
      [
        "Office document XML with a malformed encoding declaration",
        docx('<?xml version="1.0" encoding=UTF-8?>' + documentXml),
        "invalid",
      ],
      [
        "Office document XML with an unknown encoding",
        docx('<?xml version="1.0" encoding="x-fictional"?>' + documentXml),
        "invalid",
      ],
      [
        "Office document XML declaring a Python-only codec",
        docx('<?xml version="1.0" encoding="unicode_escape"?>' + documentXml),
        "invalid",
      ],
      [
        "Office XML with a UTF-8 BOM and a conflicting declaration",
        docx('\uFEFF<?xml version="1.0" encoding="ISO-8859-1"?>' + documentXml),
        "invalid",
      ],
      [
        "Office XML with a duplicate UTF-8 BOM",
        docx("\uFEFF\uFEFF" + documentXml),
        "invalid",
      ],
      [
        "Office XML encoded in UTF-16 with a matching declaration and BOM",
        docx(
          Buffer.from(
            '\uFEFF<?xml version="1.0" encoding="UTF-16"?>' + documentXml,
            "utf16le",
          ),
        ),
        "invalid",
      ],
      [
        "BOM-less UTF-16 Office XML declaring UTF-8",
        docx(
          Buffer.from(
            '<?xml version="1.0" encoding="UTF-8"?>' + documentXml,
            "utf16le",
          ),
        ),
        "invalid",
      ],
      [
        "Office XML declaring UTF-8 and containing Latin-1 bytes",
        docx(
          Buffer.from(
            '<?xml version="1.0" encoding="UTF-8"?>' + documentXml,
            "latin1",
          ),
        ),
        "invalid",
      ],
      [
        "Office relationships XML with an unsupported multibyte encoding",
        docx(undefined, "", [
          [
            "word/_rels/document.xml.rels",
            '<?xml version="1.0" encoding="Shift_JIS"?>' + relationships(),
            "",
          ],
        ]),
        "invalid",
      ],
      ["truncated PDF", pdf(["Fictional"]).subarray(0, -15), "invalid"],
      ["truncated ZIP", docx().subarray(0, -10), "invalid"],
      [
        "ZIP with bytes after the directory end",
        Buffer.concat([docx(), Buffer.of(0)]),
        "invalid",
      ],
      [
        "extension spoof",
        docx(undefined, "", [
          ["word/media/a.png", pdf(["Fictional"]), "image/png"],
        ]),
        "invalid",
      ],
      [
        "PNG with just the signature",
        docxWithImage("png", png().subarray(0, 8)),
        "invalid",
      ],
      [
        "PNG missing its terminal CRC",
        docxWithImage("png", png().subarray(0, -4)),
        "invalid",
      ],
      [
        "PNG with corrupt compressed pixels",
        docxWithImage("png", png(1, 1, Buffer.of(0))),
        "invalid",
      ],
      [
        "PNG with a reserved compression method",
        docxWithImage("png", png(1, 1, onePixel, { compression: 1 })),
        "invalid",
      ],
      [
        "PNG with a reserved filter method",
        docxWithImage("png", png(1, 1, onePixel, { filter: 1 })),
        "invalid",
      ],
      [
        "PNG with a reserved interlace method",
        docxWithImage("png", png(1, 1, onePixel, { interlace: 2 })),
        "invalid",
      ],
      ["PNG with zero width", docxWithImage("png", png(0, 1)), "invalid"],
      ["PNG with zero height", docxWithImage("png", png(1, 0)), "invalid"],
      [
        "PNG with a dimension outside the header range",
        docxWithImage("png", png(1, 2 ** 31)),
        "invalid",
      ],
      [
        "PNG with a reserved color type",
        docxWithImage("png", png(1, 1, onePixel, { colorType: 1 })),
        "invalid",
      ],
      [
        "PNG with an invalid bit depth for truecolor",
        docxWithImage("png", png(1, 1, rgbPixel, { colorType: 2, depth: 4 })),
        "invalid",
      ],
      [
        "indexed PNG missing its required palette",
        docxWithImage("png", png(1, 1, onePixel, { colorType: 3 })),
        "invalid",
      ],
      [
        "grayscale PNG with a forbidden palette",
        docxWithImage("png", png(1, 1, onePixel, { palette })),
        "invalid",
      ],
      [
        "grayscale PNG with alpha and a forbidden palette",
        docxWithImage(
          "png",
          png(1, 1, grayAlphaPixel, { colorType: 4, palette }),
        ),
        "invalid",
      ],
      [
        "indexed PNG with more palette entries than its bit depth allows",
        docxWithImage(
          "png",
          png(1, 1, onePixel, {
            colorType: 3,
            depth: 1,
            palette: Buffer.concat([palette, Buffer.of(0, 0, 0)]),
          }),
        ),
        "invalid",
      ],
      [
        "JPEG with just the signature",
        docxWithImage("jpeg", jpeg.subarray(0, 3)),
        "invalid",
      ],
      [
        "JPEG missing its end marker",
        docxWithImage("jpeg", jpeg.subarray(0, -2)),
        "invalid",
      ],
      [
        "JPEG with bytes after its end marker",
        docxWithImage("jpeg", Buffer.concat([jpeg, jpeg])),
        "invalid",
      ],
      [
        "PNG pixel limit",
        docxWithImage("png", png(4097, 4096)),
        "limit_exceeded",
      ],
      [
        "Office binary part",
        docx(undefined, "", [
          ["word/vbaProject.bin", "fictional", "vbaProject"],
        ]),
        "unsafe",
      ],
      ...["word/_rels/document.xml.rels", "word/_RELS/document.xml.RELS"].map(
        (path) =>
          [
            `Office relationship path ${path} with a generic XML MIME type`,
            docx(undefined, "", [
              [path, relationships(), "wordprocessingml.styles"],
            ]),
            "invalid",
          ] as const,
      ),
      [
        "Office relationship MIME type outside a reserved path",
        docx(undefined, "", [
          [
            "word/document.xml.rels",
            relationships(),
            "application/vnd.openxmlformats-package.relationships+xml",
          ],
        ]),
        "invalid",
      ],
      [
        "Office external relationship",
        docx(
          undefined,
          '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://example.invalid/logo.png" TargetMode="External"/>',
        ),
        "unsafe",
      ],
      [
        "Office internal path escape",
        docx(
          undefined,
          '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../fictional.png"/>',
        ),
        "invalid",
      ],
      [
        "Office XML DTD",
        docx(
          '<!DOCTYPE w:document [<!ENTITY fixture "fictional">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">&fixture;</w:document>',
        ),
        "unsafe",
      ],
      ["XLSX", xlsx(), "unsupported"],
      [
        "Word field instruction",
        docx(
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:instrText>Fictional field</w:instrText></w:r></w:p></w:body></w:document>',
        ),
        "unsafe",
      ],
      [
        "ZIP path traversal",
        zip([["../fictional.xml", "<fictional/>"]]),
        "unsafe",
      ],
      [
        "ZIP duplicate path",
        zip([
          ["fictional.xml", "a"],
          ["Fictional.XML", "b"],
        ]),
        "unsafe",
      ],
      [
        "PDF active action",
        pdf(["Fictional"], {
          extraObject:
            "<< /AA << /O << /S /JavaScript /JS (fictional) >> >> >>",
        }),
        "unsafe",
      ],
      [
        "PDF action dictionary",
        pdf(["Fictional"], { extraObject: "<< /S /Launch >>" }),
        "unsafe",
      ],
      [
        "PDF embedded file",
        pdf(["Fictional"], {
          extraObject:
            "<< /Type /EmbeddedFile /Length 0 >>\nstream\n\nendstream",
        }),
        "unsafe",
      ],
      [
        "PDF external stream",
        pdf(["Fictional"], {
          extraObject:
            "<< /F (fictional.pdf) /Length 0 >>\nstream\n\nendstream",
        }),
        "unsafe",
      ],
      [
        "PDF page limit",
        pdf(Array.from({ length: 257 }, () => "")),
        "limit_exceeded",
      ],
      [
        "ZIP expansion limit",
        zip([["huge.xml", Buffer.alloc(8 * 1024 * 1024 + 1, 97)]]),
        "limit_exceeded",
      ],
      [
        "ZIP entry whose declared size and CRC cover only a prefix",
        docx(undefined, "", [
          [
            "word/styles.xml",
            '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>extra',
            "wordprocessingml.styles",
            '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>',
          ],
        ]),
        "invalid",
      ],
    ] as const)(
      "denies %s",
      async (_, source, status) => {
        await expect(inspectDocument(source)).resolves.toEqual({ status });
        await expect(convertDocument(source)).resolves.toEqual({ status });
      },
      45_000,
    );

    it("rejects text beyond a page limit after extraction", async () => {
      const source = pdf([
        Array.from({ length: 475 }, () => "a".repeat(150)).join("\n"),
      ]);
      await expect(inspectDocument(source)).resolves.toMatchObject({
        status: "supported",
      });
      await expect(convertDocument(source)).resolves.toEqual({
        status: "limit_exceeded",
      });
    }, 45_000);

    it("rejects a PDF with a Poppler page syntax error after inspection", async () => {
      const source = pdf([""], {
        pageStream: "BT /F1 5 Tf fictionalOperator ET",
      });
      await expect(inspectDocument(source)).resolves.toMatchObject({
        status: "supported",
        format: "pdf",
      });
      await expect(convertDocument(source)).resolves.toEqual({
        status: "invalid",
      });
    }, 45_000);

    it("reports a Poppler output-open failure as a fixed worker error", async () => {
      const source = pdf(["Fictional agreement"]);
      const entryPathSource = new URL("./conversion.py", import.meta.url);
      const entrySource = await readFile(entryPathSource, "utf8");
      const scratch = await mkdtemp(join(tmpdir(), "opencharter-conversion-"));
      const run = vi.spyOn(sandbox, "runDocumentSandbox");
      try {
        const entryPath = join(scratch, "conversion.py");
        // Make the real Poppler command fail when opening its fixed output path.
        await writeFile(
          entryPath,
          `import os\nos.mkdir('/tmp/pages.txt')\n${entrySource}`,
        );
        run.mockImplementation((mode, input) =>
          runSandboxedPython(mode, input, { entryPath, timeoutMs: 20_000 }),
        );
        await expect(inspectDocument(source)).resolves.toMatchObject({
          status: "supported",
          format: "pdf",
        });
        await expect(convertDocument(source)).rejects.toMatchObject({
          name: "DocumentConversionError",
          message: "Document inspection or conversion failed",
          stack:
            "DocumentConversionError: Document inspection or conversion failed",
        });
      } finally {
        run.mockRestore();
        await rm(scratch, { recursive: true, force: true });
      }
    }, 45_000);

    it.each(["relative/libreoffice", "/tmp", "/opt/opencharter-missing"])(
      "inspects PDFs but rejects conversion with an unusable Office path (%s)",
      async (officeRoot) => {
        const source = pdf(["Fictional agreement"]);
        vi.stubEnv("OPENCHARTER_CONVERTER_LIBREOFFICE", officeRoot);
        try {
          await expect(inspectDocument(source)).resolves.toMatchObject({
            status: "supported",
            format: "pdf",
          });
          await expect(convertDocument(source)).rejects.toEqual(
            new DocumentConversionError(),
          );
        } finally {
          vi.unstubAllEnvs();
        }
      },
      25_000,
    );
  },
);
