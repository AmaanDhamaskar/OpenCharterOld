import { MAX_DOCUMENT_PAYLOAD_BYTES } from "@opencharter/signing";
import { describe, expect, it } from "vitest";
import {
  ExtractionPayloadError,
  readExtractionPayloads,
  readExtractionText,
  serializeExtractionPayloads,
} from "./extraction-payloads.ts";
import { extractTermProposals, TERM_PROPOSAL_LIMITS } from "./proposals.ts";

const limits = TERM_PROPOSAL_LIMITS;
const party = "🛰️ Ember Parcel Cooperative";
const pages = [
  {
    page: 1,
    text: [
      "🧾 Fictional agreement",
      `Party: ${party}`,
      `Party: ${party}`,
      "Amount: USD 9,007,199,254,740,993.0500",
      "Effective Date: February 29, 2024",
    ].join("\r\n"),
  },
  { page: 2, text: "" },
  { page: 3, text: `Party: ${party}\n` },
];
const proposals = extractTermProposals(pages);
const { metadata, textBytes, suggestionsBytes } = serializeExtractionPayloads(
  pages,
  proposals,
  "text",
);
const { proposal_count: proposalCount, ...textMetadata } = metadata;
const jsonBytes = (value: unknown) => Buffer.from(JSON.stringify(value));

describe("document extraction payloads", () => {
  it("round trips exact UTF-16 citations, including repeated text and astral characters", () => {
    const original = readExtractionPayloads(
      textBytes,
      suggestionsBytes,
      metadata,
    );
    expect(original.pages).toEqual(pages);
    expect(original.proposals).toEqual(proposals);
    expect(readExtractionText(textBytes, textMetadata)).toEqual(pages);
    expect(textBytes).toEqual(jsonBytes(pages));
    expect(suggestionsBytes).toEqual(jsonBytes(proposals));
    expect(metadata).toEqual({
      page_count: 3,
      proposal_count: 5,
      text_status: "text",
    });
    const starts = original.proposals.map(({ source }) => source.start);
    expect(starts[0]).toBe("🧾 Fictional agreement\r\nParty: ".length);
    expect(starts[1] - starts[0]).toBe(`${party}\r\nParty: `.length);
    expect(original.proposals[2].value).toBe("USD 9007199254740993.0500");
    expect(original.proposals[3].value).toBe("2024-02-29");
    expect(original.proposals[4].source.page).toBe(3);
    for (const { source } of original.proposals) {
      expect(
        original.pages[source.page - 1].text.slice(source.start, source.end),
      ).toBe(source.quote);
      expect(Object.isFrozen(source)).toBe(true);
    }
    expect(Object.isFrozen(original.pages)).toBe(true);
    expect(Object.isFrozen(original.pages[0])).toBe(true);
    expect(Object.isFrozen(original.proposals)).toBe(true);
    expect(Object.isFrozen(original.proposals[0])).toBe(true);
    expect(Object.isFrozen(pages)).toBe(false);
    expect(Object.isFrozen(proposals)).toBe(false);
  });

  it("preserves the supplied field order for different proposals with the same source span", () => {
    const tied = [{ ...proposals[0], field: "governingLaw" }, proposals[0]];
    const payload = serializeExtractionPayloads(pages, tied, "text");
    expect(
      readExtractionPayloads(
        payload.textBytes,
        payload.suggestionsBytes,
        payload.metadata,
      ).proposals,
    ).toEqual(tied);
  });

  it("opens exact byte views with legal JSON whitespace, key ordering and escapes", () => {
    const pageJson =
      ' \r\n[ { "text": "\\ufeff\\ud83d\\udef0 Ember", "p\\u0061ge": 1 } ]\t';
    const orderedDifferently = ` [ { "source": { "quote": "🛰 Ember", "end": 9, "page": 1, "start": 1 }, "value": "🛰 Ember", "field": "party" } ] `;
    const textView = Buffer.from(`!${pageJson}?`).subarray(1, -1);
    const suggestionView = Buffer.from(`!${orderedDifferently}?`).subarray(
      1,
      -1,
    );
    expect(
      readExtractionPayloads(textView, suggestionView, {
        text_status: "text",
        page_count: 1,
        proposal_count: 1,
      }),
    ).toEqual({
      pages: [{ page: 1, text: "\ufeff🛰 Ember" }],
      proposals: [
        {
          field: "party",
          value: "🛰 Ember",
          source: { page: 1, start: 1, end: 9, quote: "🛰 Ember" },
        },
      ],
    });
  });

  it.each(["text", "scanned"] as const)(
    "publishes empty proposals for %s pages",
    (status) => {
      const noTerms = [
        {
          page: 1,
          text: status === "text" ? "Fictional unsigned copy" : "\t\r\n",
        },
        { page: 2, text: "" },
      ];
      const encoded = serializeExtractionPayloads(noTerms, [], status);
      expect(encoded.suggestionsBytes).toEqual(Buffer.from("[]"));
      expect(encoded.metadata).toEqual({
        text_status: status,
        page_count: 2,
        proposal_count: 0,
      });
      expect(
        readExtractionPayloads(
          encoded.textBytes,
          encoded.suggestionsBytes,
          encoded.metadata,
        ),
      ).toEqual({ pages: noTerms, proposals: [] });
      expect(() =>
        readExtractionPayloads(
          encoded.textBytes,
          Buffer.from(" []"),
          encoded.metadata,
        ),
      ).toThrow(ExtractionPayloadError);
    },
  );

  it.each([
    ["empty", ""],
    ["zero pages", "[]"],
    ["object root", '{"page":1,"text":"Ember"}'],
    ["truncated JSON", '[{"page":1,"text":"Ember"}'],
    ["trailing data", '[{"page":1,"text":"Ember"}][]'],
    ["BOM", '\ufeff[{"page":1,"text":"Ember"}]'],
    ["invalid JSON whitespace", '\u00a0[{"page":1,"text":"Ember"}]'],
    ["extra key", '[{"page":1,"text":"Ember","company_id":"decoy"}]'],
    ["prototype key", '[{"page":1,"text":"Ember","__proto__":null}]'],
    ["duplicate key", '[{"page":1,"text":"decoy","text":"Ember"}]'],
    ["escaped duplicate key", '[{"page":0,"p\\u0061ge":1,"text":"Ember"}]'],
    ["nonstring text", '[{"page":1,"text":true}]'],
    ["missing text", '[{"page":1}]'],
    ["zero-based numbering", '[{"page":0,"text":"Ember"}]'],
    ["fractional numbering", '[{"page":1.0000000000000001,"text":"Ember"}]'],
    ["lone high surrogate", '[{"page":1,"text":"Ember\\ud83d"}]'],
    ["lone low surrogate", '[{"page":1,"text":"Ember\\udef0"}]'],
    ["nested array", '[[{"page":1,"text":"Ember"}]]'],
  ])("rejects %s in stored pages", (_name, json) => {
    expect(() =>
      readExtractionText(Buffer.from(json), {
        page_count: 1,
        text_status: "text",
      }),
    ).toThrow(ExtractionPayloadError);
  });

  it.each([
    Buffer.from([0xc0, 0xaf]), // Overlong encoding.
    Buffer.from([0xed, 0xa0, 0x80]), // UTF-8 encoding of a surrogate.
    Buffer.from([0xf0, 0x9f, 0x9b]), // Truncated four-byte code point.
  ])("rejects malformed UTF-8 in each derivative (%j)", (invalid) => {
    const replacement = invalid.toString("utf8");
    const source = [{ page: 1, text: `Party: Ember ${replacement}` }];
    const payload = serializeExtractionPayloads(
      source,
      extractTermProposals(source),
      "text",
    );
    const malformed = (bytes: Buffer) => {
      const index = bytes.indexOf(replacement);
      expect(index).toBeGreaterThan(0);
      return Buffer.concat([
        bytes.subarray(0, index),
        invalid,
        bytes.subarray(index + Buffer.byteLength(replacement)),
      ]);
    };
    expect(() =>
      readExtractionText(malformed(payload.textBytes), {
        page_count: 1,
        text_status: "text",
      }),
    ).toThrow(ExtractionPayloadError);
    expect(() =>
      readExtractionPayloads(
        payload.textBytes,
        malformed(payload.suggestionsBytes),
        payload.metadata,
      ),
    ).toThrow(ExtractionPayloadError);
  });

  it("rejects a document encoded as UTF-16", () => {
    const utf16 = Buffer.from(`\ufeff${textBytes.toString()}`, "utf16le");
    expect(() => readExtractionText(utf16, textMetadata)).toThrow(
      ExtractionPayloadError,
    );
  });

  it("rejects lengths hidden by byte view properties and shared backing memory", () => {
    const oversized = Buffer.alloc(MAX_DOCUMENT_PAYLOAD_BYTES + 1, " ");
    oversized.set(textBytes);
    Object.defineProperty(oversized, "byteLength", { value: textBytes.length });
    expect(() => readExtractionText(oversized, textMetadata)).toThrow(
      ExtractionPayloadError,
    );
    const shared = new Uint8Array(new SharedArrayBuffer(textBytes.length));
    shared.set(textBytes);
    expect(() => readExtractionText(shared, textMetadata)).toThrow(
      ExtractionPayloadError,
    );
  });

  it.each([
    [
      "gap",
      [
        { page: 1, text: "Ember" },
        { page: 3, text: "" },
      ],
    ],
    [
      "repeated page number",
      [
        { page: 1, text: "Ember" },
        { page: 1, text: "" },
      ],
    ],
    ["reordered pages", [pages[1], pages[0]]],
    ["extra page property", [{ ...pages[0], extra: true }]],
    ["no pages", []],
    [
      "too many pages",
      Array.from({ length: limits.pages + 1 }, (_, i) => ({
        page: i + 1,
        text: "Ember",
      })),
    ],
    [
      "oversized page",
      [{ page: 1, text: "🛰".repeat(limits.pageUnits / 2) + "a" }],
    ],
    [
      "oversized document",
      Array.from({ length: 17 }, (_, i) => ({
        page: i + 1,
        text: "a".repeat(limits.pageUnits),
      })),
    ],
  ] as const)(
    "rejects %s before sealing and after opening",
    (_name, invalidPages) => {
      expect(() =>
        serializeExtractionPayloads(invalidPages, [], "text"),
      ).toThrow(ExtractionPayloadError);
      expect(() =>
        readExtractionText(jsonBytes(invalidPages), {
          page_count: invalidPages.length,
          text_status: "text",
        }),
      ).toThrow(ExtractionPayloadError);
    },
  );

  it("checks all receipt counts and scan status against validated contents", () => {
    expect(() =>
      readExtractionText(textBytes, { ...textMetadata, page_count: 2 }),
    ).toThrow(ExtractionPayloadError);
    expect(() =>
      readExtractionText(textBytes, {
        ...textMetadata,
        text_status: "scanned",
      }),
    ).toThrow(ExtractionPayloadError);
    expect(() =>
      readExtractionText(jsonBytes([{ page: 1, text: "\t" }]), {
        page_count: 1,
        text_status: "text",
      }),
    ).toThrow(ExtractionPayloadError);
    expect(() => serializeExtractionPayloads(pages, [], "scanned")).toThrow(
      ExtractionPayloadError,
    );
    expect(() =>
      serializeExtractionPayloads([{ page: 1, text: "\t" }], [], "text"),
    ).toThrow(ExtractionPayloadError);
    expect(() =>
      readExtractionPayloads(textBytes, suggestionsBytes, {
        ...metadata,
        proposal_count: proposalCount - 1,
      }),
    ).toThrow(ExtractionPayloadError);
    const blank = [{ page: 1, text: "" }];
    expect(() =>
      serializeExtractionPayloads(blank, proposals, "scanned"),
    ).toThrow(ExtractionPayloadError);
    expect(() =>
      readExtractionPayloads(jsonBytes(blank), suggestionsBytes, {
        ...metadata,
        page_count: 1,
        text_status: "scanned",
      }),
    ).toThrow(ExtractionPayloadError);
  });

  const first = proposals[0];
  const amount = proposals[2];
  const withSource = (source: Partial<typeof first.source>) => [
    { ...first, source: { ...first.source, ...source } },
  ];

  it.each([
    ["duplicate proposal", [first, first]],
    ["reordered sources", [proposals[1], first]],
    ["reordered pages", [proposals[4], first]],
    ["unsupported field", [{ ...first, field: "company_id" }]],
    ["extra proposal property", [{ ...first, approval: true }]],
    [
      "extra source property",
      [{ ...first, source: { ...first.source, decision_index: 0 } }],
    ],
    ["negative offset", withSource({ start: -1 })],
    ["fractional offset", withSource({ start: first.source.start + 0.5 })],
    ["nonexistent page", withSource({ page: 4 })],
    ["out-of-bounds range", withSource({ end: pages[0].text.length + 1 })],
    ["inverted range", withSource({ end: first.source.start - 1 })],
    ["different original text", withSource({ quote: party.toUpperCase() })],
    ["noncanonical amount", [{ ...amount, value: amount.source.quote }]],
    [
      "noncanonical date",
      [{ ...proposals[3], value: proposals[3].source.quote }],
    ],
    [
      "incomplete scalar",
      [
        {
          ...amount,
          value: "USD 9",
          source: {
            ...amount.source,
            quote: "USD 9",
            end: amount.source.start + 5,
          },
        },
      ],
    ],
    [
      "split surrogate pair",
      [
        {
          ...first,
          value: party.slice(1),
          source: {
            ...first.source,
            start: first.source.start + 1,
            quote: party.slice(1),
          },
        },
      ],
    ],
    [
      "too many proposals",
      Array.from({ length: limits.proposals + 1 }, () => first),
    ],
  ] as const)(
    "rejects %s without changing proposal indices",
    (_name, invalidProposals) => {
      expect(() =>
        serializeExtractionPayloads(pages, invalidProposals, "text"),
      ).toThrow(ExtractionPayloadError);
      expect(() =>
        readExtractionPayloads(textBytes, jsonBytes(invalidProposals), {
          ...metadata,
          proposal_count: invalidProposals.length,
        }),
      ).toThrow(ExtractionPayloadError);
    },
  );

  it("rejects a duplicate even when the receipt count matches the deduplicated result", () => {
    expect(() =>
      readExtractionPayloads(textBytes, jsonBytes([first, first]), {
        ...metadata,
        proposal_count: 1,
      }),
    ).toThrow(ExtractionPayloadError);
  });

  it.each([
    [
      "duplicate proposal member",
      (json: string) =>
        json.replace('"field":', '"field":"party","f\\u0069eld":'),
    ],
    [
      "duplicate citation member",
      (json: string) => json.replace('"page":', '"page":1,"p\\u0061ge":'),
    ],
    ["truncation", (json: string) => json.slice(0, -1)],
    ["trailing data", (json: string) => json + "null"],
    ["BOM", (json: string) => "\ufeff" + json],
  ])("rejects %s in stored proposals", (_name, change) => {
    expect(() =>
      readExtractionPayloads(
        textBytes,
        Buffer.from(change(suggestionsBytes.toString())),
        metadata,
      ),
    ).toThrow(ExtractionPayloadError);
  });

  describe("numeric locator tokens", () => {
    const text = "1.0000000000000001 and 1e-400";
    const page = { page: 1, text };
    const proposal = {
      field: "party",
      value: text,
      source: { page: 1, start: 0, end: text.length, quote: text },
    };
    const encoded = serializeExtractionPayloads([page], [proposal], "text");
    const json = encoded.suggestionsBytes.toString();

    it.each([
      ['"page":1', '"page":1.0000000000000001'],
      ['"start":0', '"start":1e-400'],
      [`"end":${text.length}`, `"end":${text.length}.00000000000000001`],
    ])("rejects an inexact stored locator %s as %s", (original, invalid) => {
      expect(() =>
        readExtractionPayloads(
          encoded.textBytes,
          Buffer.from(json.replace(original, invalid)),
          encoded.metadata,
        ),
      ).toThrow(ExtractionPayloadError);
    });

    it("accepts exactly integral locators and preserves numeric-looking text", () => {
      const pageJson = encoded.textBytes
        .toString()
        .replace('"page":1', '"page":1.0');
      const proposalJson = json
        .replace('"page":1', '"page":10e-1')
        .replace('"start":0', '"start":0e-400')
        .replace(`"end":${text.length}`, `"end":${text.length}.00`);

      expect(
        readExtractionPayloads(
          Buffer.from(pageJson),
          Buffer.from(proposalJson),
          encoded.metadata,
        ),
      ).toEqual({ pages: [page], proposals: [proposal] });
    });
  });

  it("keeps maximum page, document, proposal and citation sizes intact", () => {
    const longestQuote = "A" + "🛰".repeat((limits.quoteUnits - 2) / 2) + "Z";
    const sourcePage = `Party: ${longestQuote}\n`;
    const maximumPages = Array.from({ length: limits.pages }, (_, i) => ({
      page: i + 1,
      text:
        i < 16
          ? (i < 2 ? sourcePage.repeat(64) : "").padEnd(limits.pageUnits, " ")
          : "",
    }));
    const maximumProposals = extractTermProposals(maximumPages);
    expect(maximumProposals).toHaveLength(limits.proposals);
    expect(maximumProposals[0].source.quote).toHaveLength(limits.quoteUnits);
    const encoded = serializeExtractionPayloads(
      maximumPages,
      maximumProposals,
      "text",
    );
    expect(
      readExtractionPayloads(
        encoded.textBytes,
        encoded.suggestionsBytes,
        encoded.metadata,
      ),
    ).toEqual({ pages: maximumPages, proposals: maximumProposals });
  });

  it("enforces the full byte and JSON code-unit limits without truncation", () => {
    const maximumText = Buffer.alloc(MAX_DOCUMENT_PAYLOAD_BYTES, " ");
    maximumText.set(textBytes);
    expect(readExtractionText(maximumText, textMetadata)).toEqual(pages);
    const maximumResponse = suggestionsBytes
      .toString()
      .padEnd(limits.responseUnits, " ");
    expect(
      readExtractionPayloads(textBytes, Buffer.from(maximumResponse), metadata)
        .proposals,
    ).toEqual(proposals);
    expect(() =>
      readExtractionPayloads(
        textBytes,
        Buffer.from(maximumResponse + " "),
        metadata,
      ),
    ).toThrow(ExtractionPayloadError);
    const oversized = Buffer.alloc(3 * limits.responseUnits + 1, " ");
    oversized.set(suggestionsBytes);
    Object.defineProperty(oversized, "byteLength", {
      value: suggestionsBytes.length,
    });
    expect(() =>
      readExtractionPayloads(textBytes, oversized, metadata),
    ).toThrow(ExtractionPayloadError);
  });

  it("rejects an oversized serialized proposal batch even when individual quotes fit", () => {
    const quote = `Ember${"\u0000".repeat(limits.quoteUnits - 6)}Z`;
    const limitedPages = [
      { page: 1, text: `Party: ${quote}\n`.repeat(64) },
      { page: 2, text: `Party: ${quote}\n`.repeat(64) },
    ];
    const tooLarge = extractTermProposals(limitedPages);
    expect(tooLarge).toHaveLength(limits.proposals);
    expect(() =>
      serializeExtractionPayloads(limitedPages, tooLarge, "text"),
    ).toThrow(ExtractionPayloadError);
  });

  it("returns a content-independent error without an underlying parser message", () => {
    const malformed = Buffer.from('[{"page":1,"text":"fictional input"}oops]');
    expect(() =>
      readExtractionText(malformed, { page_count: 1, text_status: "text" }),
    ).toThrow(new ExtractionPayloadError());
  });
});
