import * as signing from "@opencharter/signing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  extractTermProposals,
  validateTermProposals,
  type TermProposal,
} from "./proposals.ts";
import {
  openTermDecisionPayload,
  sealTermDecisionPayload,
  TermDecisionPayloadError,
} from "./term-decision-payloads.ts";

const context: signing.DocumentDecisionEncryptionContext = {
  companyId: "10000000-0000-4000-8000-000000000001",
  documentId: "10000000-0000-4000-8000-000000000002",
  versionId: "10000000-0000-4000-8000-000000000003",
  purpose: "decision",
  decisionId: "10000000-0000-4000-8000-000000000004",
  actorId: "10000000-0000-4000-8000-000000000005",
  proposalIndex: 1,
  action: "confirm",
};
const substitutedId = "10000000-0000-4000-8000-000000000006";
const correctionContext = { ...context, action: "correct" } as const;
const text = "Fictional supply agreement\nParty: Lumen 😀 Labs";
const pages = Array.from({ length: 128 }, (_, index) => ({
  page: index + 1,
  text,
}));
const proposals = Object.freeze(
  extractTermProposals(pages).map((proposal) =>
    Object.freeze({ ...proposal, source: Object.freeze(proposal.source) }),
  ),
);
const proposal = proposals[1];
const payload = { proposal, reviewedValue: proposal.value };
const firstPosition = { ...context, proposalIndex: 0 };
const firstWord = "Lumen 😀 Labs";
const firstProposal: TermProposal = {
  field: "party",
  value: firstWord,
  source: { page: 1, start: 0, end: firstWord.length, quote: firstWord },
};
const firstPayload = JSON.stringify({
  proposal: firstProposal,
  reviewedValue: firstWord,
});
let key: Uint8Array;

beforeEach(() => {
  key = signing.generateCompanyKey();
});
afterEach(() => {
  key.fill(0);
});

function sealRaw(
  raw: string | Buffer,
  binding: signing.DocumentDecisionEncryptionContext = context,
) {
  const bytes = Buffer.from(raw);
  try {
    return signing.sealDocumentPayload(key, binding, bytes);
  } finally {
    bytes.fill(0);
  }
}

function expectOpenDenial(
  envelope: unknown,
  binding = context,
  originals: readonly TermProposal[] = proposals,
) {
  expect(() =>
    openTermDecisionPayload(key, binding, originals, envelope),
  ).toThrow(TermDecisionPayloadError);
}

function expectSealDenial(
  review: unknown,
  binding = context,
  originals: readonly TermProposal[] = proposals,
) {
  expect(() =>
    sealTermDecisionPayload(key, binding, originals, review),
  ).toThrow(TermDecisionPayloadError);
}

describe("term decision payloads", () => {
  it.each([
    [{ action: "confirm" }, proposal.value],
    [
      { action: "correct", correction: "  Lumén 🛰️ Labs [fictional]  " },
      "  Lumén 🛰️ Labs [fictional]  ",
    ],
    [{ action: "dismiss" }, null],
  ] as const)(
    "records %j with the exact indexed citation",
    (review, reviewedValue) => {
      const binding = { ...context, action: review.action };
      const sealed = sealTermDecisionPayload(key, binding, proposals, review);
      const actual = openTermDecisionPayload(key, binding, proposals, sealed);
      expect(actual).toEqual({ proposal, reviewedValue });
      expect(actual.proposal.source.page).toBe(2);
      const { start, end, quote } = actual.proposal.source;
      expect(text.slice(start, end)).toBe(quote);
    },
  );

  it("opens a decision against the historical version even after a new version exists", () => {
    const historical = sealTermDecisionPayload(key, context, proposals, {
      action: "confirm",
    });
    const current = { ...context, versionId: substitutedId };
    const currentProposals = extractTermProposals([
      { page: 1, text },
      { page: 2, text: `Updated agreement\n${text}` },
    ]);
    expect(
      openTermDecisionPayload(key, context, proposals, historical),
    ).toEqual(payload);
    expectOpenDenial(historical, current, currentProposals);
    expectOpenDenial(historical, context, currentProposals);
  });

  it("authenticates all identity fields independently and rejects changed envelopes", () => {
    const sealed = sealTermDecisionPayload(key, context, proposals, {
      action: "confirm",
    });
    const bindings: signing.DocumentDecisionEncryptionContext[] = [
      { ...context, companyId: substitutedId },
      { ...context, documentId: substitutedId },
      { ...context, versionId: substitutedId },
      { ...context, actorId: substitutedId },
      { ...context, decisionId: substitutedId },
      { ...context, proposalIndex: 0 },
      { ...context, action: "correct" },
    ];
    for (const binding of bindings) expectOpenDenial(sealed, binding);
    for (const field of ["nonce", "ciphertext", "tag"] as const) {
      const encoded = sealed[field];
      const changed = (encoded.startsWith("A") ? "B" : "A") + encoded.slice(1);
      expectOpenDenial({ ...sealed, [field]: changed });
    }
    expectOpenDenial({ ...sealed, extra: true });
    expect(() =>
      openTermDecisionPayload(new Uint8Array(32), context, proposals, sealed),
    ).toThrow(TermDecisionPayloadError);
  });

  it("compares each proposal field and source locator after authentication", () => {
    const alternatives = [
      { ...proposal, field: "governingLaw" },
      { ...proposal, value: "Edited value" },
      { ...proposal, source: { ...proposal.source, page: 1 } },
      { ...proposal, source: { ...proposal.source, start: 0 } },
      {
        ...proposal,
        source: { ...proposal.source, end: proposal.source.end + 1 },
      },
      { ...proposal, source: { ...proposal.source, quote: "Edited quote" } },
      { ...proposal, source: { ...proposal.source, extra: true } },
      { ...proposal, extra: true },
    ];
    for (const changed of alternatives) {
      const envelope = sealRaw(
        JSON.stringify({ ...payload, proposal: changed }),
      );
      expectOpenDenial(envelope);
    }
  });

  it.each([0, 127])("accepts the in-range index %i", (proposalIndex) => {
    const binding = { ...context, proposalIndex };
    const sealed = sealTermDecisionPayload(key, binding, proposals, {
      action: "confirm",
    });
    expect(
      openTermDecisionPayload(key, binding, proposals, sealed).proposal,
    ).toEqual(proposals[proposalIndex]);
  });

  it("rejects absent, out-of-range and noninteger indices on both operations", () => {
    const sealed = sealRaw(JSON.stringify(payload));
    const badIndices = [-1, 128, 0.5, Number.NaN, "1", undefined];
    const review = { action: "confirm" };
    for (const index of badIndices) {
      const binding = { ...context, proposalIndex: index as number };
      expectSealDenial(review, binding);
      expectOpenDenial(sealed, binding);
    }
    const shortArray = proposals.slice(0, 1);
    expectSealDenial(review, context, shortArray);
    expectOpenDenial(sealed, context, shortArray);
  });

  it.each([
    undefined,
    {},
    { action: "approve" },
    { action: "confirm", correction: undefined },
    { action: "confirm", correction: null },
    { action: "confirm", proposalIndex: 0 },
    { action: "confirm", source: {} },
    { action: "correct", correction: "different action" },
    { action: "dismiss" },
    Object.create({ action: "confirm" }) as unknown,
  ])(
    "requires an explicit matching review with only its own declared fields (%j)",
    (review) => expectSealDenial(review),
  );

  it("rejects a correction supplied with an explicit dismissal", () => {
    expectSealDenial(
      { action: "dismiss", correction: "extra" },
      { ...context, action: "dismiss" },
    );
  });

  it.each([
    ["confirm", null],
    ["confirm", "edited value"],
    ["dismiss", proposal.value],
    ["correct", null],
  ] as const)(
    "rejects an authenticated %s payload with reviewed value %j",
    (action, reviewedValue) => {
      const binding = { ...context, action };
      const sealed = sealRaw(
        JSON.stringify({ proposal, reviewedValue }),
        binding,
      );
      expectOpenDenial(sealed, binding);
    },
  );

  it.each([
    undefined,
    null,
    123,
    "",
    " \t\n\u0085\u200b",
    "\ud800",
    "😀".repeat(256) + "x",
  ])(
    "rejects a missing, malformed, blank or oversized correction (%j)",
    (correction) => {
      expectSealDenial({ action: "correct", correction }, correctionContext);
      const sealed = sealRaw(
        JSON.stringify({ proposal, reviewedValue: correction }),
        correctionContext,
      );
      expectOpenDenial(sealed, correctionContext);
    },
  );

  it("allows exactly 512 UTF-16 units without changing the correction", () => {
    const correction = "😀".repeat(256);
    const sealed = sealTermDecisionPayload(key, correctionContext, proposals, {
      action: "correct",
      correction,
    });
    expect(
      openTermDecisionPayload(key, correctionContext, proposals, sealed)
        .reviewedValue,
    ).toBe(correction);
  });

  it.each([
    [
      "Effective Date: 2020-02-29",
      "2024-02-29",
      [
        "2026-02-29",
        "1900-02-29",
        "0000-01-01",
        "February 29, 2024",
        "2024-02-29T00:00:00Z",
      ],
    ],
    ["Execution Date: 2020-02-29", "2000-02-29", ["2024-02-30"]],
    ["Expiration Date: 2020-02-29", "9999-12-31", ["2024-13-01"]],
    ["Renewal Date: 2020-02-29", "2024-01-01", ["2024-1-1"]],
    [
      "Amount: USD 12.50",
      "JPY -123456789012345678901234.123456789012",
      [
        "USD 1e3",
        "USD 1,000.00",
        "USD 1.0000000000000",
        "usd 1",
        "USD  1",
        "CHF 1",
        "USD 1234567890123456789012345",
        "USD 100\n",
      ],
    ],
    [
      "Liability Cap: USD 12.50",
      "EUR 9007199254740993.1000",
      ["$12.50", "EUR +9"],
    ],
    ["Valuation Cap: USD 12.50", "GBP 0.0000", ["GBP 01.00", "GBP NaN"]],
  ] as const)(
    "validates exact scalar corrections for %s",
    (source, correction, rejected) => {
      const originals = extractTermProposals([{ page: 1, text: source }]);
      const binding = { ...correctionContext, proposalIndex: 0 };
      const sealed = sealTermDecisionPayload(key, binding, originals, {
        action: "correct",
        correction,
      });
      expect(
        openTermDecisionPayload(key, binding, originals, sealed).reviewedValue,
      ).toBe(correction);
      for (const invalid of rejected) {
        expectSealDenial(
          { action: "correct", correction: invalid },
          binding,
          originals,
        );
        const malformed = sealRaw(
          JSON.stringify({ proposal: originals[0], reviewedValue: invalid }),
          binding,
        );
        expectOpenDenial(malformed, binding, originals);
      }
    },
  );

  it("accepts unambiguous JSON with member order, whitespace and escapes", () => {
    const raw = ` { "reviewed\\u0056alue" : ${JSON.stringify(proposal.value).replace("😀", "\\ud83d\\ude00")},\n"proposal": ${JSON.stringify(proposal)} } `;
    expect(
      openTermDecisionPayload(key, context, proposals, sealRaw(raw)),
    ).toEqual(payload);
  });

  it("round-trips a verified negative-zero offset without changing the proposal", () => {
    const original = JSON.stringify([firstProposal]).replace(
      '"start":0',
      '"start":-0',
    );
    const verified = validateTermProposals(
      [{ page: 1, text: firstWord }],
      original,
    );
    expect(verified[0].source.start).toBe(-0);

    const envelope = sealTermDecisionPayload(key, firstPosition, verified, {
      action: "confirm",
    });
    const opened = openTermDecisionPayload(
      key,
      firstPosition,
      verified,
      envelope,
    );
    expect(opened.proposal).toBe(verified[0]);
    expect(opened.proposal.source.start).toBe(-0);
    expect(opened.reviewedValue).toBe(firstWord);
  });

  it("accepts exact integer locators written with decimal fractions and exponents", () => {
    const raw = firstPayload
      .replace('"page":1', '"page":10e-1')
      .replace('"start":0', '"start":-0.00E-400')
      .replace(`"end":${firstWord.length}`, `"end":${firstWord.length}.00`);
    expect(
      openTermDecisionPayload(
        key,
        firstPosition,
        [firstProposal],
        sealRaw(raw, firstPosition),
      ),
    ).toEqual({ proposal: firstProposal, reviewedValue: firstWord });
  });

  it.each([
    ["start", "1e-400"],
    ["start", "-1e-400"],
    ["page", "1.00000000000000001"],
    ["page", "100000000000000001e-17"],
    ["end", `${firstWord.length}.00000000000000001`],
  ] as const)(
    "rejects fractional %s token %s before comparison",
    (locator, token) => {
      const raw = firstPayload.replace(
        `"${locator}":${firstProposal.source[locator]}`,
        `"${locator}":${token}`,
      );
      expectOpenDenial(sealRaw(raw, firstPosition), firstPosition, [
        firstProposal,
      ]);
    },
  );

  it("rejects malformed UTF-8 inside an otherwise valid correction", () => {
    const raw = Buffer.from(JSON.stringify({ proposal, reviewedValue: "~" }));
    raw[raw.lastIndexOf(0x7e)] = 0x80;
    expectOpenDenial(sealRaw(raw, correctionContext), correctionContext);
  });

  it("rejects duplicate names at each level and other invalid JSON shapes", () => {
    const valid = JSON.stringify(payload);
    const invalid = [
      `\ufeff${valid}`,
      valid.slice(0, -1),
      `${valid}\n{}`,
      `[${valid}]`,
      valid.replace('"proposal":', '"proposal":null,"propo\\u0073al":'),
      valid.replace('"field":', '"field":null,"field":'),
      valid.replace('"quote":', '"quote":null,"quo\\u0074e":'),
      valid.replace(
        '"reviewedValue":',
        '"reviewedValue":null,"reviewedValue":',
      ),
      valid.replace('"reviewedValue":', '"__proto__":{},"reviewedValue":'),
      valid.replace('"reviewedValue":', '"extra":true,"reviewedValue":'),
      JSON.stringify({ proposal }),
      JSON.stringify({ reviewedValue: proposal.value }),
    ];
    for (const raw of invalid) expectOpenDenial(sealRaw(raw));
  });

  it("rejects ciphertext over 16 KiB before calling T43", () => {
    const valid = JSON.stringify(payload);
    const atLimit = valid.padEnd(
      valid.length + 16 * 1024 - Buffer.byteLength(valid),
    );
    const exact = sealRaw(atLimit);
    const oversized = sealRaw(`${atLimit} `);
    using open = vi.spyOn(signing, "openDocumentPayload");
    expect(openTermDecisionPayload(key, context, proposals, exact)).toEqual(
      payload,
    );
    expectOpenDenial(oversized);
    expect(open).toHaveBeenCalledOnce();
  });

  it("clears owned plaintext after sealing, opening and post-authentication failure", () => {
    const malformed = sealRaw('{"private":"fictional value"}');
    using seal = vi.spyOn(signing, "sealDocumentPayload");
    using open = vi.spyOn(signing, "openDocumentPayload");
    const review = { action: "confirm" };
    const envelope = sealTermDecisionPayload(key, context, proposals, review);
    expect(() =>
      sealTermDecisionPayload(new Uint8Array(0), context, proposals, review),
    ).toThrow(TermDecisionPayloadError);
    expect(openTermDecisionPayload(key, context, proposals, envelope)).toEqual(
      payload,
    );
    expect(() =>
      openTermDecisionPayload(key, context, proposals, malformed),
    ).toThrow(new TermDecisionPayloadError());
    expect(seal).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledTimes(2);
    for (const [, , plaintext] of seal.mock.calls) {
      expect(plaintext.every((byte) => byte === 0)).toBe(true);
    }
    for (const result of open.mock.results) {
      expect(
        result.type === "return" && result.value.every((byte) => byte === 0),
      ).toBe(true);
    }
    expect(key.some((byte) => byte !== 0)).toBe(true);
  });
});
