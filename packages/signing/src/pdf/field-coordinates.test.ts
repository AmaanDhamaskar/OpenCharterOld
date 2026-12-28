// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import type { EnvelopePlan } from "../envelope-plan.ts";
import { mapNormalizedPdfFields } from "./field-coordinates.ts";
import { inspectorControlSet } from "./inspector-handoff-fixtures.ts";
import { readPdfLayout } from "./layout.ts";
import type { OpenPdfRaster } from "./normalized-background.ts";
import { freezeNormalizedPdfSet } from "./normalized-freeze.ts";
import { readPdfDocumentGeometry } from "./page-geometry.ts";
import { admitPdfSourceSet } from "./source-admission.ts";
import { PdfValueReader } from "./values.ts";

const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");

async function fixture(
  routing: "serial" | "parallel" = "serial",
  edit?: (fields: EnvelopePlan["fields"]) => void,
  signal?: AbortSignal,
) {
  const { projection, review, sources } = inspectorControlSet({
    mode: "sealed",
  });
  if (routing === "serial") {
    projection.mode = "standard";
    review.mode = "standard";
  }
  const { plan } = review;
  const one = plan.recipients[0].id;
  const two = "ad940000-0000-4000-8000-000000000100";
  plan.recipients.push({ id: two, role: "signer" });
  plan.routing =
    routing === "serial"
      ? { kind: routing, recipientIds: [two, one] }
      : { kind: routing };
  review.grants.push(
    ...review.grants.map((grant) => ({ ...grant, recipientId: two })),
  );

  const topLeft = plan.fields[0];
  topLeft.rect = { x: 0, y: 0, width: 3_000, height: 3_000 };
  const add = (
    kind: EnvelopePlan["fields"][number]["kind"],
    recipientId: string,
    x: number,
    y: number,
    doc = 0,
    page = 1,
  ) => ({
    id: `ad940000-0000-4000-8000-00000000020${plan.fields.length}`,
    kind,
    recipientId,
    documentId: plan.documents[doc].id,
    page,
    rect: { x, y, width: 3_000, height: 3_000 },
  });
  plan.fields.unshift(add("text", two, 7_000, 0));
  plan.fields.push(add("signature", two, 0, 7_000));
  plan.fields.push(add("checkbox", one, 7_000, 7_000));
  const date = add("date", two, 0, 0, 1);
  date.rect.width = 250;
  plan.fields.push(date);
  plan.fields.push(add("initials", one, 0, 0, 0, 2));
  plan.fields.push(add("text", one, 3_000, 0));
  edit?.(plan.fields);
  const sourceSet = await admitPdfSourceSet(
    projection,
    review,
    sources,
    signal,
  );
  assert(sourceSet.success);
  return { review, sourceSet, signal };
}

function raster(change?: "reverse" | "short" | "extra"): OpenPdfRaster {
  return async (source) => {
    const ordered = source.geometry.pages;
    const pages =
      change === "reverse"
        ? [...ordered].reverse()
        : change === "short"
          ? ordered.slice(0, -1)
          : change === "extra"
            ? [...ordered, ordered[0]]
            : ordered;
    let index = 0;
    return async () => {
      const page = pages[index];
      if (!page) {
        return undefined;
      }
      const observed = {
        ...page,
        documentId: source.documentId,
        documentVersionId: source.documentVersionId,
        pageNumber: ++index,
        format: "rgb8" as const,
        byteLength: page.pixels * 3,
      };
      return {
        observed,
        async rasterize(length) {
          return { observed, rgb: new Uint8Array(length) };
        },
      };
    };
  };
}

function tokenInTenBillionths(token: string) {
  expect(token).toMatch(/^\d+(?:\.\d{1,10})?$/);
  const [whole, fraction = ""] = token.split(".");
  return BigInt(whole) * 10_000_000_000n + BigInt(fraction.padEnd(10, "0"));
}

describe("bind reviewed fields to normalized PDF coordinates", () => {
  it.each(["serial", "parallel"] as const)(
    "maps the exact measured bounds in reviewed order with %s routing",
    async (routing) => {
      const input = await fixture(routing);
      const normalized = await freezeNormalizedPdfSet(writer, input, raster());
      const result = mapNormalizedPdfFields(normalized, input.review);
      assert(result.success);

      const measured = await Promise.all(
        normalized.documents.map(async ({ pdf }) => {
          const reader = new PdfValueReader(
            new Uint8Array(await pdf.arrayBuffer()),
          );
          return readPdfDocumentGeometry(
            reader,
            readPdfLayout(reader),
            128,
            128_000_000,
          );
        }),
      );
      const assignment = ({
        id,
        kind,
        recipientId,
        documentId,
        page,
      }: Omit<EnvelopePlan["fields"][number], "rect">) => ({
        id,
        kind,
        recipientId,
        documentId,
        page,
      });
      expect(result.fields.map(assignment)).toEqual(
        input.review.plan.fields.map(assignment),
      );
      for (const [index, field] of result.fields.entries()) {
        const doc = normalized.documents[field.documentIndex];
        const page = measured[field.documentIndex].pages[field.page - 1];
        expect(field.documentId).toBe(doc.documentId);
        expect(field.documentVersionId).toBe(doc.documentVersionId);
        expect(field.pageObjectNumber).toBe(page.objectNumber);

        const [, , width, height] = page.boxesInMillionths.media;
        const plannedField = input.review.plan.fields[index];
        const { x, y, width: w, height: h } = plannedField.rect;
        const bounds = field.pdfBoundsInTenBillionths;
        expect(bounds).toEqual({
          left: width * x,
          right: width * (x + w),
          bottom: height * (10_000 - y - h),
          top: height * (10_000 - y),
        });

        const pixels = field.pixelBounds;
        const fullHeight = height * 10_000;
        const pixelSize = 5_000_000_000;
        expect(pixels).toEqual({
          left: Math.ceil(bounds.left / pixelSize),
          top: Math.ceil((fullHeight - bounds.top) / pixelSize),
          right: Math.floor(bounds.right / pixelSize),
          bottom: Math.floor((fullHeight - bounds.bottom) / pixelSize),
        });
        const { pdfClip } = field;
        const clipX = tokenInTenBillionths(pdfClip.x);
        const clipY = tokenInTenBillionths(pdfClip.y);
        const clipWidth = tokenInTenBillionths(pdfClip.width);
        const clipHeight = tokenInTenBillionths(pdfClip.height);
        expect(clipX).toBeGreaterThan(BigInt(pixels.left * pixelSize));
        expect(clipY).toBeGreaterThan(
          BigInt(fullHeight - pixels.bottom * pixelSize),
        );
        expect(clipX + clipWidth).toBeLessThan(
          BigInt(pixels.right * pixelSize),
        );
        expect(clipY + clipHeight).toBeLessThan(
          BigInt(fullHeight - pixels.top * pixelSize),
        );
        expect(clipWidth).toBeGreaterThan(0n);
        expect(clipHeight).toBeGreaterThan(0n);
      }

      // The first page was clipped and rotated before normalization.
      const [topRight, topLeft, bottomLeft, bottomRight, date, , abutting] =
        result.fields;
      expect(date.pixelBounds.right).toBe(1);
      expect(date.pdfClip).toMatchObject({
        x: "0.0009765625",
        width: "0.498046875",
      });
      expect(topLeft.pixelBounds).toEqual({
        left: 0,
        top: 0,
        right: 149,
        bottom: 180,
      });
      expect(topRight.pixelBounds).toEqual({
        left: 350,
        top: 0,
        right: 499,
        bottom: 180,
      });
      expect(bottomLeft.pixelBounds).toEqual({
        left: 0,
        top: 421,
        right: 149,
        bottom: 601,
      });
      expect(bottomRight.pixelBounds).toEqual({
        left: 350,
        top: 421,
        right: 499,
        bottom: 601,
      });
      expect(abutting.pdfBoundsInTenBillionths.left).toBe(
        topLeft.pdfBoundsInTenBillionths.right,
      );
      expect(abutting.pixelBounds.left).toBeGreaterThanOrEqual(
        topLeft.pixelBounds.right,
      );
      expect(
        Number(topLeft.pdfClip.x) + Number(topLeft.pdfClip.width),
      ).toBeLessThan(Number(abutting.pdfClip.x));
    },
  );

  it("rejects tiny pixel spans without returning any fields", async () => {
    const input = await fixture("parallel", (fields) => {
      const last = fields.at(-1);
      assert(last);
      last.rect.width = 1;
    });
    const normalized = await freezeNormalizedPdfSet(writer, input, raster());
    expect(mapNormalizedPdfFields(normalized, input.review)).toEqual({
      success: false,
      code: "unusable_field_geometry",
    });
  });

  it.each(["reverse", "short", "extra"] as const)(
    "denies a renderer with %s page measurements before geometry can be used",
    async (change) => {
      const input = await fixture();
      await expect(
        freezeNormalizedPdfSet(writer, input, raster(change)),
      ).rejects.toHaveProperty("code", "invalid_document");
    },
  );

  it("denies mapping a frozen set after cancellation", async () => {
    const controller = new AbortController();
    const input = await fixture("serial", undefined, controller.signal);
    const normalized = await freezeNormalizedPdfSet(writer, input, raster());
    expect(mapNormalizedPdfFields(normalized, input.review)).toMatchObject({
      success: true,
    });

    controller.abort();
    expect(mapNormalizedPdfFields(normalized, input.review)).toEqual({
      success: false,
      code: "review_mismatch",
    });
  });

  it("denies changed reviews, crossed slots and wrong counts", async () => {
    const input = await fixture();
    const normalized = await freezeNormalizedPdfSet(writer, input, raster());
    const failure = { success: false, code: "review_mismatch" };
    expect(
      mapNormalizedPdfFields(normalized, structuredClone(input.review)),
    ).toEqual(failure);
    expect(
      mapNormalizedPdfFields(
        { ...normalized, documents: [...normalized.documents].reverse() },
        input.review,
      ),
    ).toEqual(failure);
    const [first, second] = normalized.documents;
    expect(
      mapNormalizedPdfFields(
        {
          ...normalized,
          documents: [{ ...first, pages: first.pages.slice(1) }, second],
        },
        input.review,
      ),
    ).toEqual(failure);

    const result = mapNormalizedPdfFields(normalized, input.review);
    assert(result.success);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.fields)).toBe(true);
    expect(Object.isFrozen(result.fields[0])).toBe(true);
    expect(Object.isFrozen(result.fields[0].pdfClip)).toBe(true);
    expect(Object.isFrozen(result.fields[0].pixelBounds)).toBe(true);
    const { pdfBoundsInTenBillionths } = result.fields[0];
    expect(Object.isFrozen(pdfBoundsInTenBillionths)).toBe(true);
    expect(Reflect.set(first.pages[0], "widthMillionths", 1)).toBe(false);

    input.review.plan.fields[0].rect.x -= 1;
    expect(mapNormalizedPdfFields(normalized, input.review)).toEqual(failure);
    Object.assign(
      input.review.plan.fields[0].rect,
      input.review.plan.fields[1].rect,
    );
    expect(mapNormalizedPdfFields(normalized, input.review)).toEqual(failure);
  });

  it("maps a complete standard secure-send set to no fields", async () => {
    const { projection, review, sources } = inspectorControlSet();
    const sourceSet = await admitPdfSourceSet(projection, review, sources);
    assert(sourceSet.success);
    const normalized = await freezeNormalizedPdfSet(
      writer,
      { sourceSet, review },
      raster(),
    );
    expect(mapNormalizedPdfFields(normalized, review)).toEqual({
      success: true,
      fields: [],
    });
  });
});
