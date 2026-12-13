import { describe, expect, it, vi } from "vitest";
import { docx, pdf, pptx, xlsx, zip } from "./conversion-fixtures.ts";
import {
  convertDocument,
  DocumentConversionError,
  inspectDocument,
} from "./conversion.ts";

const screen = [
  { page: 1, text: "Fictional agreement\n\n" },
  { page: 2, text: "Second fictional page\n\n" },
];

describe.skipIf(process.env.OPENCHARTER_CONVERSION_INTEGRATION !== "1")(
  "real isolated parser and converters",
  () => {
    it("inspects and extracts ordered pages from the original bytes", async () => {
      const source = pdf(["Fictional agreement", "Second fictional page"], {
        signature: true,
      });
      const original = Buffer.from(source);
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
      expect(source.equals(original)).toBe(true);
    }, 45_000);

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

    it.each([
      ["HTML", Buffer.from("<html><p>Fictional</p></html>"), "unsupported"],
      ["plain ZIP", zip([["notes.txt", "fictional notes"]]), "unsupported"],
      ["broken OOXML", docx("<broken"), "invalid"],
      ["truncated PDF", pdf(["Fictional"]).subarray(0, -15), "invalid"],
      ["truncated ZIP", docx().subarray(0, -10), "invalid"],
      [
        "extension spoof",
        docx(undefined, "", [
          ["word/media/a.png", pdf(["Fictional"]), "image/png"],
        ]),
        "invalid",
      ],
      [
        "Office binary part",
        docx(undefined, "", [
          ["word/vbaProject.bin", "fictional", "vbaProject"],
        ]),
        "unsafe",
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
            "word/media/fictional.png",
            Buffer.from("89504e470d0a1a0a00000000", "hex"),
            "image/png",
            Buffer.from("89504e470d0a1a0a", "hex"),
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

    it("fails closed for an unavailable runtime", async () => {
      vi.stubEnv(
        "OPENCHARTER_CONVERTER_LIBREOFFICE",
        "/opt/opencharter-missing",
      );
      try {
        await expect(convertDocument(docx())).rejects.toEqual(
          new DocumentConversionError(),
        );
      } finally {
        vi.unstubAllEnvs();
      }
    }, 25_000);
  },
);
