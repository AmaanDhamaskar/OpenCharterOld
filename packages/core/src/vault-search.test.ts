import { describe, expect, it } from "vitest";
import {
  compareVaultSearchResults,
  matchesVaultSearchResponse,
  vaultSearchLimits,
  vaultSearchResponseSchema,
} from "./vault-search.ts";

const documentId = "00000000-0000-0000-0000-000000000002";
const versionId = "00000000-0000-0000-0000-000000000004";
const afterDocumentId = "00000000-0000-0000-0000-000000000001";
const nextAfterDocumentId = "00000000-0000-0000-0000-000000000003";
const identity = { companyId: versionId, userId: documentId };
const hit = {
  title: "Fictional title",
  snippet: "Approval",
  snippetStart: 1,
  score: 0.5,
  source: { documentId, versionId, page: 1, start: 0, end: 9 },
};
const window = {
  ...identity,
  afterDocumentId,
  nextAfterDocumentId,
  results: [hit],
};

describe("vault search response contract", () => {
  it("binds tenant, actor and cursor and accepts empty continuations", () => {
    const response = vaultSearchResponseSchema
      .strict()
      .parse({ ...window, results: [] });
    expect(
      matchesVaultSearchResponse(
        response,
        { query: "approval", afterDocumentId },
        identity,
      ),
    ).toBe(true);
    expect(
      matchesVaultSearchResponse(response, { query: "approval" }, identity),
    ).toBe(false);
    expect(
      matchesVaultSearchResponse(
        response,
        { query: "approval", afterDocumentId },
        { ...identity, userId: versionId },
      ),
    ).toBe(false);
  });

  it("rejects misordered, duplicate and out-of-window hits, bad spans and backwards cursors", () => {
    const other = { ...hit, score: 1, source: { ...hit.source, page: 2 } };
    const ordered = [hit, other].sort(compareVaultSearchResults);
    expect(
      vaultSearchResponseSchema.parse({ ...window, results: ordered }).results,
    ).toEqual([other, hit]);
    for (const body of [
      { ...window, results: [hit, other] },
      { ...window, results: [hit, hit] },
      { ...window, results: [{ ...hit, score: 1 }, hit] },
      { ...window, results: [{ ...hit, snippetStart: 2 }] },
      {
        ...window,
        results: [{ ...hit, source: { ...hit.source, documentId: versionId } }],
      },
      { ...window, nextAfterDocumentId: afterDocumentId },
    ]) {
      expect(vaultSearchResponseSchema.safeParse(body).success).toBe(false);
    }
  });

  it("keeps the maximum valid window below the vault byte ceiling even with escaped text", () => {
    const result = {
      ...hit,
      title: "\u0001".repeat(255),
      snippet: "\u0001".repeat(vaultSearchLimits.snippetUnits),
      snippetStart: 65_000,
      source: { ...hit.source, page: 256, start: 65_000, end: 65_536 },
      score: 0.12345678912345678,
    };
    const encoder = new TextEncoder();
    const frame = encoder.encode(
      JSON.stringify({ ...window, results: [] }),
    ).byteLength;
    const row = encoder.encode(JSON.stringify(result)).byteLength + 1;
    expect(frame + row * vaultSearchLimits.results).toBeLessThan(
      12 * 1024 * 1024,
    );
  });
});
