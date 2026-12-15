import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEquityLedgerSession } from "../auth/session";
import {
  listEquityEvidenceChoices,
  verifyEquityEvidenceChoices,
} from "./evidence-picker";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../auth/config", () => ({
  supabaseConfig: () => ({
    url: "https://synthetic.example",
    key: "fake-public-key",
  }),
}));
vi.mock("../auth/session", () => ({ getEquityLedgerSession: vi.fn() }));
vi.mock("../auth/supabase", () => ({
  createSessionClient: async () => ({ auth: { getUser } }),
}));

function id(value: number) {
  return `10000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
}

const companyId = id(1);
const userId = id(2);
const membershipId = id(3);
const otherId = id(4);
const timestamp = "2026-12-01T00:00:00.123456+00:00";
const selection = {
  companyId,
  userId,
  membershipId,
  membershipUpdatedAt: timestamp,
  role: "member",
  workspaceScopes: ["equity"],
  revision: "0",
};
const grant = {
  company_id: companyId,
  user_id: userId,
  id: membershipId,
  role: "member",
  workspace_scopes: ["equity"],
  updated_at: timestamp,
};

function row(version: number, documentId: string, versionNumber = 1) {
  return {
    id: id(version),
    company_id: companyId,
    document_id: documentId,
    version_number: versionNumber,
    created_at: timestamp,
    document: {
      id: documentId,
      company_id: companyId,
      title: "Fictional signed agreement",
      workspace_scope: "equity",
      privileged: false,
    },
  };
}

const original = row(10, id(100));
const newer = row(11, id(100), 2);
const duplicateTitle = row(12, id(101));
const instrument = {
  documentId: original.document_id,
  versionId: original.id,
  page: 0,
};
const consent = {
  documentId: duplicateTitle.document_id,
  versionId: duplicateTitle.id,
  page: 0,
};
const omitted = { instrument: null, consent: null };
const fetchMock = vi.fn<typeof fetch>();
const verifySession = vi.mocked(getEquityLedgerSession);
let activeGrant: typeof grant;
let rows: (typeof original)[];
let readVersions: (url: URL) => Response;

function ledgerRows(items: unknown[]) {
  return Response.json(items, {
    headers: {
      "Content-Range": items.length ? "0-0/1" : "*/0",
      "Preference-Applied": "handling=strict, count=exact, timezone=UTC",
    },
  });
}

function versionRequests() {
  return fetchMock.mock.calls.filter(([url]) =>
    String(url).includes("/document_versions"),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  activeGrant = grant;
  rows = [original, newer, duplicateTitle];
  readVersions = (url) => {
    const offset = Number(url.searchParams.get("offset"));
    const limit = Number(url.searchParams.get("limit"));
    return Response.json(rows.slice(offset, offset + limit));
  };
  verifySession.mockResolvedValue({
    status: "authorized",
    companyId,
    userId,
    bearer: "Bearer fake-caller-token",
    expiry: Date.now() + 60_000,
  });
  getUser.mockResolvedValue({
    data: { user: { id: userId, is_anonymous: false } },
    error: null,
  });
  fetchMock.mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/memberships")
      return ledgerRows([activeGrant]);
    if (url.pathname === "/rest/v1/ocf_objects") return ledgerRows([]);
    if (url.pathname === "/rest/v1/document_versions") return readVersions(url);
    throw new Error("Unexpected metadata endpoint");
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("listEquityEvidenceChoices", () => {
  it("pages older versions and identical titles", async () => {
    rows.push(
      ...Array.from({ length: 19 }, (_, index) =>
        row(13 + index, id(102 + index)),
      ),
    );
    const first = await listEquityEvidenceChoices({ selection });
    expect(first.items).toHaveLength(20);
    expect(first.items.slice(0, 3)).toEqual(
      [original, newer, duplicateTitle].map((version) => ({
        documentId: version.document_id,
        versionId: version.id,
        title: version.document.title,
        versionNumber: version.version_number,
        page: 0,
      })),
    );
    expect(first.nextPage).toBe(1);
    const last = await listEquityEvidenceChoices({
      selection,
      page: first.nextPage,
    });
    expect(last.items.map(({ versionId }) => versionId)).toEqual([
      id(30),
      id(31),
    ]);
    expect(last.nextPage).toBeNull();
    const requests = versionRequests();
    expect(
      requests.map(([input]) => {
        const params = new URL(String(input)).searchParams;
        return [params.get("offset"), params.get("limit")];
      }),
    ).toEqual([
      ["0", "21"],
      ["20", "21"],
      ["22", "19"],
    ]);
    for (const [input, options] of requests) {
      const url = new URL(String(input));
      expect(url.searchParams.get("document.workspace_scope")).toBe(
        "eq.equity",
      );
      expect(url.searchParams.get("document.privileged")).toBe("eq.false");
      expect(url.searchParams.get("company_id")).toBe(`eq.${companyId}`);
      expect(url.searchParams.get("order")).toBe("created_at.asc,id.asc");
      expect(String(url)).not.toContain(original.document_id);
      expect(String(url)).not.toContain(original.id);
      expect(String(url)).not.toContain("Fictional");
      expect(options?.cache).toBe("no-store");
      expect(new Headers(options?.headers).get("authorization")).toBe(
        "Bearer fake-caller-token",
      );
    }
  });

  it.each([7, 20])("pages through a PostgREST row cap of %i", async (cap) => {
    rows.push(
      ...Array.from({ length: 40 }, (_, index) =>
        row(13 + index, id(102 + index)),
      ),
    );
    readVersions = (url) => {
      const offset = Number(url.searchParams.get("offset"));
      const limit = Math.min(cap, Number(url.searchParams.get("limit")));
      const items = rows.slice(offset, offset + limit);
      return Response.json(items, {
        headers: {
          "Content-Range": items.length
            ? `${offset}-${offset + items.length - 1}/*`
            : "*/*",
        },
      });
    };

    const first = await listEquityEvidenceChoices({ selection });
    const second = await listEquityEvidenceChoices({ selection, page: 1 });
    const last = await listEquityEvidenceChoices({ selection, page: 2 });

    const pages = [first, second, last];
    expect(pages.map(({ nextPage }) => nextPage)).toEqual([1, 2, null]);
    expect(pages.map(({ items }) => items.length)).toEqual([20, 20, 3]);
    expect(
      pages.flatMap(({ items }) =>
        items.map(({ versionId, page }) => [versionId, page]),
      ),
    ).toEqual(rows.map(({ id }, index) => [id, Math.floor(index / 20)]));

    const { documentId, versionId, page } = second.items[19];
    await expect(
      verifyEquityEvidenceChoices(
        {
          selection,
          choices: [{ instrument, consent: { documentId, versionId, page } }],
        },
        ["synthetic-one"],
      ),
    ).resolves.toEqual([
      {
        transaction_id: "synthetic-one",
        kind: "instrument",
        document_id: original.document_id,
        document_version_id: original.id,
      },
      {
        transaction_id: "synthetic-one",
        kind: "consent",
        document_id: documentId,
        document_version_id: versionId,
      },
    ]);
  });

  it.each([
    { input: { userId: otherId }, code: "forbidden" },
    { input: { companyId: otherId }, code: "forbidden" },
    { input: { membershipId: otherId }, code: "changed" },
    { input: { revision: "1" }, code: "changed" },
  ])("rejects a different T80 selection", async ({ input, code }) => {
    await expect(
      listEquityEvidenceChoices({ selection: { ...selection, ...input } }),
    ).rejects.toMatchObject({ code });
    expect(versionRequests()).toHaveLength(0);
  });

  it.each([
    { role: "member", workspace_scopes: ["legal"] },
    { role: "counsel", workspace_scopes: ["equity"] },
  ])("requires Equity proposal authority", async (assignment) => {
    activeGrant = { ...grant, ...assignment };
    await expect(
      listEquityEvidenceChoices({
        selection: {
          ...selection,
          role: activeGrant.role,
          workspaceScopes: activeGrant.workspace_scopes,
        },
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(versionRequests()).toHaveLength(0);
  });

  it.each([
    { company_id: otherId },
    { workspace_scope: "legal" },
    { privileged: true },
  ])("rejects an ineligible catalog response", async (document) => {
    readVersions = () =>
      Response.json([
        { ...original, document: { ...original.document, ...document } },
      ]);
    await expect(
      listEquityEvidenceChoices({ selection }),
    ).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("rechecks authority before releasing version metadata", async () => {
    const read = readVersions;
    readVersions = (url) => {
      activeGrant = {
        ...grant,
        updated_at: "2026-12-01T00:00:00.123457+00:00",
      };
      return read(url);
    };
    await expect(
      listEquityEvidenceChoices({ selection }),
    ).rejects.toMatchObject({
      code: "changed",
    });
  });
});

describe("verifyEquityEvidenceChoices", () => {
  it("binds exact links and handles independent omissions", async () => {
    const evidence = await verifyEquityEvidenceChoices(
      {
        selection,
        choices: [
          { instrument, consent },
          { ...omitted, instrument },
          { ...omitted, consent },
          omitted,
        ],
      },
      ["synthetic-one", "synthetic-two", "synthetic-three", "synthetic-four"],
    );
    const instrumentFields = {
      kind: "instrument",
      document_id: original.document_id,
      document_version_id: original.id,
    };
    const consentFields = {
      kind: "consent",
      document_id: duplicateTitle.document_id,
      document_version_id: duplicateTitle.id,
    };
    expect(evidence).toEqual([
      { transaction_id: "synthetic-one", ...instrumentFields },
      { transaction_id: "synthetic-one", ...consentFields },
      { transaction_id: "synthetic-two", ...instrumentFields },
      { transaction_id: "synthetic-three", ...consentFields },
    ]);
    expect(versionRequests()).toHaveLength(2);
  });

  it.each([
    { ...instrument, documentId: duplicateTitle.document_id },
    { ...instrument, versionId: id(999) },
    { ...instrument, page: 1 },
  ])("rejects stale pairs and version mismatches", async (ref) => {
    await expect(
      verifyEquityEvidenceChoices(
        { selection, choices: [{ instrument: ref, consent }] },
        ["synthetic-one"],
      ),
    ).rejects.toMatchObject({ code: "changed" });
  });

  it.each([
    { status: 401, code: "unauthenticated" },
    { status: 403, code: "forbidden" },
    { status: 500, code: "unavailable" },
  ])("preserves read failures", async ({ status, code }) => {
    readVersions = () => new Response("synthetic private response", { status });
    await expect(
      verifyEquityEvidenceChoices(
        { selection, choices: [{ ...omitted, instrument }] },
        ["synthetic-one"],
      ),
    ).rejects.toMatchObject({
      code,
      message: expect.not.stringContaining("private response"),
    });
  });

  it("requires an explicit pair per transaction", async () => {
    for (const choices of [
      [{ instrument }],
      [{ ...omitted, transaction_id: "browser-ID" }],
      [omitted, omitted],
    ]) {
      await expect(
        verifyEquityEvidenceChoices({ selection, choices }, ["synthetic-one"]),
      ).rejects.toMatchObject({ code: "invalid_request" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(
      verifyEquityEvidenceChoices({ selection, choices: [omitted] }, [
        "synthetic-one",
      ]),
    ).resolves.toEqual([]);
    expect(versionRequests()).toHaveLength(0);
  });
});
