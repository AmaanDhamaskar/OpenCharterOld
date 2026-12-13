import { describe, expect, it } from "vitest";
import { convertDocument, inspectDocument } from "./conversion.ts";
import {
  createLumenAgreementPdf,
  createLumenPrivilegedMemoPdf,
  lumenAgreementExpectations,
  lumenAgreementFilenames,
  lumenAgreementSearchPhrase,
  lumenPrivilegedMemoFilename,
  lumenPrivilegedMemoSearchMarker,
} from "./lumen-agreement-fixture.ts";

const versions = [1, 2] as const;

describe("Lumen Labs agreement fixtures", () => {
  it.each(versions)("returns stable, independent PDF bytes for v%i", (v) => {
    const original = createLumenAgreementPdf(v);
    const copy = createLumenAgreementPdf(v);
    expect(original.subarray(0, 5).toString()).toBe("%PDF-");
    expect(copy).toEqual(original);
    expect(copy).not.toBe(original);
    copy[0] = 0;
    expect(original.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("distinguishes the public agreement versions", () => {
    expect(lumenAgreementFilenames[1]).not.toBe(lumenAgreementFilenames[2]);
    expect(createLumenAgreementPdf(1)).not.toEqual(createLumenAgreementPdf(2));
  });

  it("creates a separate, stable memo with overlapping search text", () => {
    const memo = createLumenPrivilegedMemoPdf();
    expect(memo).toEqual(createLumenPrivilegedMemoPdf());
    const source = memo.toString("ascii");
    expect(source).toMatch(/^%PDF-/);
    expect(source).toContain("Fictional privileged Legal memo");
    expect(source).toContain(lumenAgreementSearchPhrase);
    expect(source).toContain(lumenPrivilegedMemoSearchMarker);

    for (const v of versions) {
      expect(lumenPrivilegedMemoFilename).not.toBe(lumenAgreementFilenames[v]);
      expect(createLumenAgreementPdf(v).toString("ascii")).not.toContain(
        lumenPrivilegedMemoSearchMarker,
      );
    }
  });
});

describe.skipIf(process.env.OPENCHARTER_CONVERSION_INTEGRATION !== "1")(
  "real conversion of public Lumen Labs agreements",
  () => {
    it.each(versions)(
      "inspects v%i and extracts the exact labelled source occurrences",
      async (v) => {
        const bytes = createLumenAgreementPdf(v);
        const original = Buffer.from(bytes);
        await expect(inspectDocument(bytes)).resolves.toEqual({
          status: "supported",
          format: "pdf",
          mediaType: "application/pdf",
        });

        const result = await convertDocument(bytes);
        if (result.status !== "text") {
          throw new Error(
            `Expected text from agreement v${v}, got ${result.status}`,
          );
        }
        expect(result.format).toBe("pdf");
        expect(result.canonicalPdf).toBeUndefined();
        expect(result.pages.map(({ page }) => page)).toEqual([1, 2]);
        expect(bytes).toEqual(original);

        const [first, second] = result.pages.map(({ text }) => text);
        expect(first.split("\n")).toEqual(
          expect.arrayContaining([
            "Fictional demo - Calibration services agreement",
            "The supplier will complete violet lantern calibration for twelve bench sensors.",
            "The supplier will deliver a report with serial numbers and test results.",
            "The company will pay within 15 days of accepting the report and receiving an invoice.",
            "Planning example: 30 calendar days after written notice",
          ]),
        );
        expect(second.split("\n")).toEqual(
          expect.arrayContaining([
            "Fictional demo - Notices and signatures",
            "Delivery example: 30 calendar days after written notice",
            "Simulated signatures for this fictional demonstration",
            "Lumen Labs, Inc. - /s/ Elin Raymere - Chief Operating Officer",
            "Indigo Lantern Calibration Co. - /s/ Ivo Wickfern - Service Director",
            "Signed on: March 10, 2026",
          ]),
        );
        expect(first.split(lumenAgreementSearchPhrase)).toHaveLength(2);
        expect(second).not.toContain(lumenAgreementSearchPhrase);
        expect(
          first.split("30 calendar days after written notice"),
        ).toHaveLength(2);
        expect(
          second.split("30 calendar days after written notice"),
        ).toHaveLength(3);

        for (const {
          label,
          page,
          quote,
          occurrence,
        } of lumenAgreementExpectations[v]) {
          const text = result.pages[page - 1].text;
          const segments = text.split(quote);
          expect(segments.length, label).toBeGreaterThan(occurrence);
          expect(segments[occurrence - 1].split("\n").at(-1), label).toBe(
            `${label}: `,
          );
          expect(segments[occurrence].startsWith("\n"), label).toBe(true);
        }

        const otherAmount = v === 1 ? "USD 14,625.50" : "USD 12,450.75";
        expect(first).not.toContain(otherAmount);
        expect(second).not.toContain("Purchase Amount:");
      },
      45_000,
    );

    it("declines an agreement transfer truncated before the PDF end marker", async () => {
      const incomplete = createLumenAgreementPdf(1).subarray(0, -6);
      await expect(inspectDocument(incomplete)).resolves.toEqual({
        status: "invalid",
      });
      await expect(convertDocument(incomplete)).resolves.toEqual({
        status: "invalid",
      });
    }, 45_000);
  },
);
