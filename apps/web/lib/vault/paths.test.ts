import { expect, it } from "vitest";
import {
  readVaultRoute,
  vaultCatalogPath,
  vaultHistoryPath,
  vaultPath,
  vaultReviewPath,
} from "./paths";

const documentId = "8aced280-1d86-45a9-ae60-62496325c3c3";
const versionId = "601db970-24e2-42c3-96d4-f9534e028198";
const decisionId = "821db970-24e2-42c3-96d4-f9534e028198";
const timestamp = "2026-12-13T10:30:24.000019Z";

it("builds scoped identity-only links, normalizing IDs without accepting arbitrary segments", () => {
  expect(vaultPath("record")).toBe("/vault");
  expect(
    vaultPath("legal", { documentId: documentId.toUpperCase(), versionId }),
  ).toBe(`/legal/vault/${documentId}/versions/${versionId}`);
  expect(() => vaultPath("record", { documentId: "../inbox" })).toThrow();
  expect(() =>
    vaultPath("record", { documentId, versionId: "?name=fictional" }),
  ).toThrow();
  expect(
    readVaultRoute([documentId.toUpperCase(), "versions", versionId], {}),
  ).toEqual({
    type: "version",
    documentId,
    versionId,
  });
  expect(readVaultRoute([documentId], {})).toMatchObject({
    type: "history",
    documentId,
  });
});

it("opens one exact review page and optionally one recorded decision", () => {
  const target = { documentId, versionId };
  expect(vaultReviewPath("record", target, 1)).toBe(
    `/vault/${documentId}/versions/${versionId}?page=1`,
  );
  expect(vaultReviewPath("legal", target, 256, decisionId.toUpperCase())).toBe(
    `/legal/vault/${documentId}/versions/${versionId}?page=256&decision=${decisionId}`,
  );
  expect(
    readVaultRoute([documentId, "versions", versionId], {
      page: "2",
      decision: decisionId.toUpperCase(),
    }),
  ).toEqual({ type: "version", ...target, page: 2, decision: decisionId });
  expect(() => vaultReviewPath("record", target, 257)).toThrow();
  expect(() =>
    vaultReviewPath("record", target, 1, "source passage"),
  ).toThrow();
});

it("round-trips scoped pagination without truncating a catalog timestamp", () => {
  const cursor = { createdAt: timestamp, id: documentId };
  const url = new URL(
    vaultCatalogPath("compliance", "tax", cursor),
    "https://fixture.invalid",
  );
  expect(url.pathname).toBe("/compliance/vault");
  expect(
    readVaultRoute(undefined, Object.fromEntries(url.searchParams)),
  ).toEqual({
    type: "catalog",
    folder: "tax",
    after: cursor,
  });
  expect(vaultCatalogPath("compliance", "tax")).toBe(
    "/compliance/vault?folder=tax",
  );
  expect(vaultHistoryPath("legal", documentId, 21)).toBe(
    `/legal/vault/${documentId}?before=21`,
  );
  expect(readVaultRoute([documentId], { before: "21" })).toEqual({
    type: "history",
    documentId,
    before: 21,
  });
});

it.each([
  `2026-12-13T10:30:24Z~${documentId}~abcdef`,
  `2026-12-13T10:30:24.1+00:00~${documentId}`,
])(
  "rejects noncanonical catalog cursors at the 64-character limit: %s",
  (after) => {
    expect(after).toHaveLength(64);
    expect(readVaultRoute(undefined, { after })).toBeNull();
  },
);

it.each([
  [undefined, { folder: ["formation", "legal"] }],
  [undefined, { company: documentId }],
  [undefined, { after: `2026-02-30T10:30:24.000019Z~${documentId}` }],
  [undefined, { after: `${timestamp}~${documentId}~` }],
  [[documentId], { before: "2147483648" }],
  [[documentId], { before: ["2", "3"] }],
  [[documentId], { before: "1e2" }],
  [[documentId, "versions", versionId], { folder: "formation" }],
  [[documentId, "versions", versionId], { query: "source passage" }],
  [[documentId, "versions", versionId], { page: "0" }],
  [[documentId, "versions", versionId], { page: "02" }],
  [[documentId, "versions", versionId], { page: "257" }],
  [[documentId, "versions", versionId], { page: ["2", "3"] }],
  [
    [documentId, "versions", versionId],
    { page: "2", decision: "source passage" },
  ],
  [[documentId, "versions", versionId], { decision: decisionId }],
  [[documentId], { page: "2" }],
  [[documentId, "versions"], {}],
  [[documentId, "other", versionId], {}],
] satisfies [string[] | undefined, unknown][])(
  "rejects invalid route inputs %j %j",
  (segments, query) => {
    expect(readVaultRoute(segments, query)).toBeNull();
  },
);
