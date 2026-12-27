// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  verifyCandidatePdfSealCoverage,
  verifyIssuedPdfSealCoverage,
} from "./seal-coverage.ts";
import {
  createBlankSealReservation,
  encodeIssuedSealReservation,
  PDF_SEAL_PROFILE_V1,
} from "./seal-reservation.ts";
import { PdfValueReader } from "./values.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const blank = decoder.decode(createBlankSealReservation());
const der = Uint8Array.of(0x30, 0x03, 0x04, 0x01, 0xab);
const otherDer = Uint8Array.of(0x30, 0x03, 0x04, 0x01, 0xcd);
const rangeSlot = "!".repeat(80);
const catalog = "<< /Type /Catalog /Pages 2 0 R /AcroForm 5 0 R >>";
const form = "<< /Fields [6 0 R] /SigFlags 3 >>";
const field =
  "<< /Type /Annot /Subtype /Widget /FT /Sig /T (Seal)" +
  " /Rect [0 0 0 0] /P 3 0 R /V 7 0 R >>";
const content = "q Q\n% marker A";

type Span = { start: number; end: number };
type RangeContext = Span & { length: number; fakeStart: number };
type FixtureOptions = {
  token?: string;
  catalog?: string;
  form?: string;
  field?: string;
  inlineSignature?: boolean;
  signature?: (dictionary: string) => string;
  extra?: string[];
  payload?: string;
  range?: (context: RangeContext) => string;
};

function rangeFor({ start, end, length }: RangeContext): string {
  return "[0 " + start + " " + end + " " + (length - end) + "]";
}

function fixture(options: FixtureOptions = {}) {
  const token = options.token ?? blank;
  const payload = options.payload ?? content;
  const source =
    "<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached" +
    " /ByteRange " +
    rangeSlot +
    " /Contents " +
    token +
    " >>";
  const signature = options.signature?.(source) ?? source;
  const objects = [
    options.catalog ?? catalog,
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1 1] /Contents 4 0 R /Annots [6 0 R] >>",
    "<< /Length " + payload.length + " >>\nstream\n" + payload + "\nendstream",
    options.form ?? form,
    options.field ??
      (options.inlineSignature ? field.replace("7 0 R", signature) : field),
    options.inlineSignature ? "null" : signature,
    ...(options.extra ?? []),
  ];

  let text = "%PDF-1.7\n";
  const rows = ["0000000000 65535 f "];
  for (const [index, object] of objects.entries()) {
    rows.push(String(text.length).padStart(10, "0") + " 00000 n ");
    text += [index + 1 + " 0 obj", object, "endobj", ""].join("\n");
  }
  const xref = text.length;
  text += [
    "xref",
    "0 " + rows.length,
    ...rows,
    "trailer",
    "<< /Size " + rows.length + " /Root 1 0 R >>",
    "startxref",
    String(xref),
    "%%EOF",
  ].join("\n");

  // Measure the test fixture from its serialization, independently of the reader.
  const tokenPrefix = "/Contents ";
  const start = text.lastIndexOf(tokenPrefix + token) + tokenPrefix.length;
  const fakeStart = text.indexOf(tokenPrefix + token) + tokenPrefix.length;
  const end = start + token.length;
  const context = { start, end, fakeStart, length: text.length };
  const range = options.range?.(context) ?? rangeFor(context);
  text = text.replace(rangeSlot, range.padEnd(rangeSlot.length));
  return { bytes: encoder.encode(text), text, start, end, xref };
}

function reader(bytes: Uint8Array<ArrayBuffer>): PdfValueReader {
  return new PdfValueReader(bytes);
}

function candidate(options: FixtureOptions = {}) {
  return verifyCandidatePdfSealCoverage(reader(fixture(options).bytes));
}

async function issuedToken(bytes = der) {
  const issued = await encodeIssuedSealReservation(PDF_SEAL_PROFILE_V1, bytes);
  if (!issued) {
    throw new Error("Invalid synthetic fixture.");
  }
  return {
    token: decoder.decode(issued.token),
    evidence: {
      profile: issued.profile,
      validatedDer: bytes,
      tokenSha256: issued.tokenSha256,
    },
  };
}

function sha256(...parts: Uint8Array[]): string {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(part);
  }
  return hash.digest("hex");
}

describe("complete PDF seal coverage", () => {
  it("measures covered bytes on the reservation's snapshot", async () => {
    const { token, evidence } = await issuedToken();
    const blankPdf = fixture();
    const finalPdf = fixture({ token });
    const padded = encoder.encode("prefix" + blankPdf.text + "suffix");
    const source = padded.subarray(6, padded.length - 6);
    const candidateReader = reader(source);
    source.fill(0);

    const checkedBlank = await verifyCandidatePdfSealCoverage(candidateReader);
    const checkedFinal = await verifyIssuedPdfSealCoverage(
      reader(finalPdf.bytes),
      evidence,
    );

    for (const [pdf, checked] of [
      [blankPdf, checkedBlank],
      [finalPdf, checkedFinal],
    ] as const) {
      const { start, end, bytes } = pdf;
      const signatureStart = pdf.text.indexOf("<< /Type /Sig ");
      const signatureEnd = pdf.text.indexOf(" >>", end) + 3;
      expect(checked).toEqual({
        catalogObjectNumber: 1,
        fieldObjectNumber: 6,
        signatureObjectNumber: 7,
        signature: { start: signatureStart, end: signatureEnd },
        reservation: { start, end },
        byteRange: [0, start, end, bytes.length - end],
        coveredSha256: sha256(bytes.subarray(0, start), bytes.subarray(end)),
        tokenSha256: sha256(bytes.subarray(start, end)),
        fileSha256: sha256(bytes),
      });
    }
    expect(checkedBlank.coveredSha256).toBe(checkedFinal.coveredSha256);
    expect(checkedBlank.tokenSha256).not.toBe(checkedFinal.tokenSha256);
    expect(checkedBlank.fileSha256).not.toBe(checkedFinal.fileSha256);
  });

  it("resolves inline dictionaries and an indexed Fields array", async () => {
    await expect(
      candidate({
        catalog: catalog.replace("5 0 R", form.replace("[6 0 R]", "8 0 R")),
        form: "null",
        inlineSignature: true,
        extra: ["[6 0 R]"],
      }),
    ).resolves.toMatchObject({
      catalogObjectNumber: 1,
      fieldObjectNumber: 6,
      signatureObjectNumber: 6,
    });
  });

  it("measures covered changes independently of the issued token", async () => {
    const { token, evidence } = await issuedToken();
    const before = await verifyIssuedPdfSealCoverage(
      reader(fixture({ token }).bytes),
      evidence,
    );
    const after = await verifyIssuedPdfSealCoverage(
      reader(fixture({ token, payload: content.replace("A", "B") }).bytes),
      evidence,
    );
    expect(after.byteRange).toEqual(before.byteRange);
    expect(after.tokenSha256).toBe(before.tokenSha256);
    expect(after.coveredSha256).not.toBe(before.coveredSha256);
    expect(after.fileSha256).not.toBe(before.fileSha256);
  });

  it("rejects a different issuance with a canonical token", async () => {
    const { evidence } = await issuedToken();
    const other = await issuedToken(otherDer);
    const { bytes } = fixture({ token: other.token });
    await expect(
      verifyIssuedPdfSealCoverage(reader(bytes), other.evidence),
    ).resolves.toMatchObject({ tokenSha256: other.evidence.tokenSha256 });
    await expect(
      verifyIssuedPdfSealCoverage(reader(bytes), {
        ...other.evidence,
        tokenSha256: evidence.tokenSha256,
      }),
    ).rejects.toMatchObject({ code: "verification_failed" });
    await expect(
      verifyIssuedPdfSealCoverage(reader(bytes), evidence),
    ).rejects.toMatchObject({ code: "verification_failed" });
  });

  it("requires canonical bytes for each reservation", async () => {
    const { token, evidence } = await issuedToken();
    await expect(candidate({ token })).rejects.toMatchObject({
      code: "verification_failed",
    });

    const alternatives = [
      blank,
      token.replace("AB", "ab"),
      token.replace("AB", "A "),
      token.slice(0, -3) + "01>",
      token.slice(0, -2) + ">",
      "(" + token.slice(1, -1) + ")",
    ];
    for (const changedToken of alternatives) {
      await expect(
        verifyIssuedPdfSealCoverage(
          reader(fixture({ token: changedToken }).bytes),
          evidence,
        ),
      ).rejects.toMatchObject({ code: "verification_failed" });
    }

    const blankWithSpace = "< " + blank.slice(2);
    await expect(candidate({ token: blankWithSpace })).rejects.toMatchObject({
      code: "verification_failed",
    });
  });

  it.each<[string, NonNullable<FixtureOptions["range"]>]>([
    [
      "skips the first byte",
      ({ start, end, length }) =>
        "[1 " + (start - 1) + " " + end + " " + (length - end) + "]",
    ],
    [
      "widens the hole",
      (span) => rangeFor({ ...span, start: span.start - 1, end: span.end + 1 }),
    ],
    [
      "moves past the opening delimiter",
      (span) => rangeFor({ ...span, start: span.start + 1 }),
    ],
    [
      "ends before EOF",
      (span) => rangeFor({ ...span, length: span.length - 1 }),
    ],
    [
      "ends beyond EOF",
      (span) => rangeFor({ ...span, length: span.length + 1 }),
    ],
    ["uses a plus sign", (span) => rangeFor(span).replace("0 ", "+0 ")],
    ["uses negative zero", (span) => rangeFor(span).replace("0 ", "-0 ")],
    ["includes leading zeroes", (span) => rangeFor(span).replace("0 ", "00 ")],
    ["uses a real number", (span) => rangeFor(span).replace("0 ", "0.0 ")],
    [
      "includes an out-of-bounds integer",
      (span) => rangeFor(span).replace("0 ", "9007199254740991 "),
    ],
    [
      "includes an overflowing integer",
      (span) => rangeFor(span).replace("0 ", "9007199254740992 "),
    ],
    ["contains a reference", (span) => rangeFor(span).replace("0 ", "8 0 R ")],
    ["is indirect", () => "8 0 R"],
    ["has too few items", ({ start, end }) => "[0 " + start + " " + end + "]"],
    ["has an extra item", (span) => rangeFor(span).replace("]", " 0]")],
  ])("rejects a ByteRange that %s", async (_label, range) => {
    await expect(candidate({ range, extra: ["0"] })).rejects.toMatchObject({
      code: "verification_failed",
    });
  });

  it.each<[string, NonNullable<FixtureOptions["signature"]>]>([
    ["missing range", (dict) => dict.replace(" /ByteRange " + rangeSlot, "")],
    [
      "duplicate range",
      (dict) => dict.replace(" /Contents ", " /ByteRange [] /Contents "),
    ],
    ["escaped range key", (dict) => dict.replace("/ByteRange", "/Byte#52ange")],
    ["missing contents", (dict) => dict.replace(" /Contents " + blank, "")],
    [
      "duplicate contents",
      (dict) => dict.replace(" /Contents ", " /Contents <00> /Contents "),
    ],
    ["indirect contents", (dict) => dict.replace(blank, "8 0 R")],
    [
      "wrong signature type",
      (dict) => dict.replace("/Type /Sig", "/Type /DocTimeStamp"),
    ],
    ["indirect filter", (dict) => dict.replace("/Adobe.PPKLite", "9 0 R")],
    ["wrong filter", (dict) => dict.replace("/Adobe.PPKLite", "/Other")],
    [
      "wrong subfilter",
      (dict) => dict.replace("/ETSI.CAdES.detached", "/adbe.pkcs7.detached"),
    ],
  ])("rejects a signature dictionary with %s", async (_label, signature) => {
    await expect(
      candidate({ signature, extra: [blank, "/Adobe.PPKLite"] }),
    ).rejects.toMatchObject({ code: "verification_failed" });
  });

  it.each<[string, FixtureOptions]>([
    ["missing form", { catalog: catalog.replace(" /AcroForm 5 0 R", "") }],
    ["wrong catalog", { catalog: catalog.replace("/Catalog", "/Page") }],
    ["form as stream", { catalog: catalog.replace("5 0 R", "4 0 R") }],
    [
      "alias catalog and form",
      { catalog: catalog.replace("5 0 R", "1 0 R /Fields [6 0 R]") },
    ],
    [
      "alternate permission signature",
      { catalog: catalog.replace(" >>", " /Perms << /DocMDP 7 0 R >> >>") },
    ],
    ["missing Fields", { form: "<< /SigFlags 3 >>" }],
    ["duplicated field reference", { form: "<< /Fields [6 0 R 6 0 R] >>" }],
    ["wrong field type", { field: field.replace("/Sig", "/Tx") }],
    [
      "nonterminal field",
      { field: field.replace(" >>", " /Kids [8 0 R] >>"), extra: ["null"] },
    ],
    ["cyclic parent", { field: field.replace(" >>", " /Parent 6 0 R >>") }],
    ["missing signature value", { field: field.replace(" /V 7 0 R", "") }],
    ["signature as stream", { field: field.replace("7 0 R", "4 0 R") }],
    ["extra form", { extra: ["<< /Fields [6 0 R] >>"] }],
    ["hidden field", { extra: ["<< /FT /Sig /V 7 0 R >>"] }],
    ["inheriting dictionary", { extra: ["<< /Parent 6 0 R /V 7 0 R >>"] }],
    ["unreachable signature", { extra: ["<< /Type /Sig >>"] }],
    ["extra nested signature", { extra: ["[<< /Type /DocTimeStamp >>]"] }],
    ["extra lookalike signature", { extra: ["<< /ByteRange [0 1 2 3] >>"] }],
  ])("rejects %s", async (_label, options) => {
    await expect(candidate(options)).rejects.toMatchObject({
      code: "verification_failed",
    });
  });

  it("skips a complete fake reservation inside stream data", async () => {
    const payload =
      "q Q\n% << /Type /Sig /ByteRange [0 1 2 3] /Contents " + blank;
    const pdf = fixture({ payload });
    await expect(candidate({ payload })).resolves.toMatchObject({
      reservation: { start: pdf.start, end: pdf.end },
    });
    await expect(
      candidate({
        payload,
        range: (span) =>
          rangeFor({
            ...span,
            start: span.fakeStart,
            end: span.fakeStart + blank.length,
          }),
      }),
    ).rejects.toMatchObject({ code: "verification_failed" });
  });

  it("rejects a newline or revision added after freezing", async () => {
    const { text, xref } = fixture();
    const appended = "\n8 0 obj\n<< /Title (Synthetic) >>\nendobj\n";
    const revision =
      appended +
      [
        "xref",
        "8 1",
        String(text.length + 1).padStart(10, "0") + " 00000 n ",
        "trailer",
        "<< /Size 9 /Root 1 0 R /Prev " + xref + " >>",
        "startxref",
        String(text.length + appended.length),
        "%%EOF",
      ].join("\n");
    for (const addition of ["\n", "payload", revision]) {
      await expect(
        verifyCandidatePdfSealCoverage(reader(encoder.encode(text + addition))),
      ).rejects.toMatchObject({ code: "verification_failed" });
    }
  });
});
