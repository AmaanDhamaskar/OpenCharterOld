import { createAgentSupabaseFetch } from "@opencharter/core/server/agent-verified-fetch";
import { readEquityLedgerSnapshotWithEvidence } from "@opencharter/core/server/equity-ledger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeProposalJsonBytes } from "../../../../packages/equity/src/ocf/json-bytes.ts";

vi.mock(
  "../../../../packages/core/src/verified-supabase-request.ts",
  () =>
    import("../../../../packages/core/src/verified-supabase-request.fixture.ts"),
);

vi.mock("../../../../packages/core/src/agent-network-diagnostics.ts", () => {
  return import("../../../../packages/core/src/agent-startup.fixture.ts");
});

function uuid(number: number) {
  return `ed000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
}

const companyId = uuid(1);
const userId = uuid(2);
const grant = {
  company_id: companyId,
  user_id: userId,
  id: uuid(3),
  updated_at: "2026-12-01T12:00:00.123456+00:00",
  role: "counsel",
  workspace_scopes: ["equity"],
};
const instrumentDocument = { id: uuid(4), title: "Fictional approval packet" };
const consentDocument = { ...instrumentDocument, id: uuid(6) };
const instrument = {
  document_id: instrumentDocument.id,
  document_version_id: uuid(5),
};
const consent = {
  document_id: consentDocument.id,
  document_version_id: uuid(7),
};
const newerInstrument = { ...instrument, document_version_id: uuid(8) };

function object(position: number, objectType = "TX_STOCK_ISSUANCE") {
  return {
    company_id: companyId,
    id: uuid(100 + position),
    ledger_revision: "1",
    position,
    source: "native",
    object_type: objectType,
    ocf_id: `fictional-${position}`,
    payload: { id: `fictional-${position}`, object_type: objectType },
  };
}

function evidenceItem(row: ReturnType<typeof object>, links = {}) {
  return {
    transaction_row_id: row.id,
    instrument: null,
    consent: null,
    ...links,
  };
}

function evidencePage(items: unknown[]) {
  return {
    company_id: grant.company_id,
    actor_id: grant.user_id,
    membership_id: grant.id,
    membership_updated_at: grant.updated_at,
    items,
  };
}

function rowsReply(rows: unknown[], total = rows.length, offset = 0) {
  return Response.json(rows, {
    status: rows.length < total ? 206 : 200,
    headers: {
      "Content-Range": rows.length
        ? `${offset}-${offset + rows.length - 1}/${total}`
        : "*/0",
      "Preference-Applied": "handling=strict, count=exact, timezone=UTC",
    },
  });
}

const fetchMock = vi.fn<typeof fetch>();
const verifyBearer = vi.fn<() => Promise<void>>();
const configuredOrigin = "https://equity.synthetic.example";

function queueLedger(rows: ReturnType<typeof object>[]) {
  const head = rows.at(-1);
  const heads = head
    ? [
        {
          company_id: head.company_id,
          id: head.id,
          ledger_revision: head.ledger_revision,
          position: head.position,
        },
      ]
    : [];
  const queueHead = () =>
    fetchMock.mockResolvedValueOnce(rowsReply(heads, rows.length));
  fetchMock.mockResolvedValueOnce(rowsReply([grant]));
  queueHead();
  for (let offset = 0; offset < rows.length; offset += 250) {
    fetchMock.mockResolvedValueOnce(
      rowsReply(rows.slice(offset, offset + 250), rows.length, offset),
    );
  }
  return (finalGrant: unknown[] = [grant]) => {
    queueHead().mockResolvedValueOnce(rowsReply([grant]));
    queueHead().mockResolvedValueOnce(rowsReply(finalGrant));
  };
}

function readWithEvidence(
  signal?: AbortSignal,
  requestFetch?: typeof fetch,
  url = configuredOrigin,
) {
  return readEquityLedgerSnapshotWithEvidence(
    { companyId, userId },
    async () => ({
      url,
      requestFetch,
      key: "fictional-public-key",
      bearer: "Bearer fictional-caller-token",
      expiry: Date.now() + 60_000,
      verifyBearer,
    }),
    decodeProposalJsonBytes,
    signal,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("posted evidence under the ledger snapshot grant", () => {
  it.each([
    { objects: [] },
    { objects: [object(1, "ISSUER"), object(2, "STAKEHOLDER")] },
  ])(
    "returns complete empty evidence for a ledger without transactions (%#)",
    async ({ objects }) => {
      queueLedger(objects)();
      await expect(readWithEvidence()).resolves.toEqual({
        companyId,
        revision: objects.length ? "1" : "0",
        objects,
        postedEvidence: [],
      });
      expect(fetchMock).toHaveBeenCalledTimes(objects.length ? 7 : 6);
    },
  );

  it("pages the transaction projection and preserves exact historical versions and independent nulls", async () => {
    const both = object(1);
    const relationship = object(2, "CE_STAKEHOLDER_RELATIONSHIP");
    const status = object(3, "CE_STAKEHOLDER_STATUS");
    const firstPage = [
      both,
      relationship,
      status,
      ...Array.from({ length: 247 }, (_, index) =>
        object(index + 5, "TX_STOCK_TRANSFER"),
      ),
    ];
    const last = object(252, "TX_STOCK_CANCELLATION");
    const rows = [
      both,
      relationship,
      status,
      object(4, "ISSUER"),
      ...firstPage.slice(3),
      last,
    ];
    const finish = queueLedger(rows);
    const firstItems = [
      evidenceItem(both, { instrument, consent }),
      evidenceItem(relationship, { consent }), // Instrument left the Equity catalog.
      evidenceItem(status, { instrument: newerInstrument }), // Same document, a different reviewed version.
      ...firstPage.slice(3).map((row) => evidenceItem(row)),
    ];
    const lastItem = evidenceItem(last);
    fetchMock.mockResolvedValueOnce(Response.json(evidencePage(firstItems)));
    fetchMock.mockResolvedValueOnce(Response.json(evidencePage([lastItem])));
    finish();

    const result = await readWithEvidence();
    expect(result).toEqual({
      companyId,
      revision: "1",
      objects: rows,
      postedEvidence: [...firstItems, lastItem].map((item, index) => ({
        ...item,
        transaction_id: [...firstPage, last][index].ocf_id,
      })),
    });
    expect(fetchMock).toHaveBeenCalledTimes(10);
    const signal = fetchMock.mock.calls[0][1]?.signal;
    for (const [index, batch] of [
      [4, firstPage],
      [5, [last]],
    ] as const) {
      expect(fetchMock.mock.calls[index]).toEqual([
        new URL("/rest/v1/rpc/read_posted_equity_evidence", configuredOrigin),
        {
          method: "POST",
          cache: "no-store",
          redirect: "error",
          headers: {
            Accept: "application/json",
            "Accept-Encoding": "identity",
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            apikey: "fictional-public-key",
            Authorization: "Bearer fictional-caller-token",
          },
          body: JSON.stringify({
            p_company_id: companyId,
            p_membership_id: grant.id,
            p_membership_updated_at: grant.updated_at,
            p_transaction_row_ids: batch.map(({ id }) => id),
          }),
          signal,
        },
      ]);
    }
    expect(verifyBearer).toHaveBeenCalledOnce();
    expect(verifyBearer.mock.invocationCallOrder[0]).toBeGreaterThan(
      fetchMock.mock.invocationCallOrder[7],
    );
    expect(verifyBearer.mock.invocationCallOrder[0]).toBeLessThan(
      fetchMock.mock.invocationCallOrder[8],
    );
  });

  it.each([false, true])(
    "protects every posted-evidence page with the bound transport (denied: %s)",
    async (denied) => {
      const rows = Array.from({ length: 251 }, (_, index) => object(index + 1));
      const finish = queueLedger(rows);
      fetchMock.mockImplementationOnce(async () => {
        if (denied) vi.stubEnv("NODE_DEBUG", "http");
        return Response.json(
          evidencePage(rows.slice(0, 250).map((row) => evidenceItem(row))),
        );
      });
      fetchMock.mockResolvedValueOnce(
        Response.json(evidencePage([evidenceItem(rows[250])])),
      );
      finish();
      const origin = "http://127.0.0.1:54321";
      const result = readWithEvidence(
        undefined,
        createAgentSupabaseFetch(origin),
        origin,
      );

      if (denied) {
        await expect(result).rejects.toMatchObject({ code: "unavailable" });
        expect(verifyBearer).not.toHaveBeenCalled();
      } else {
        const snapshot = await result;
        expect(snapshot.postedEvidence).toHaveLength(251);
        expect(verifyBearer).toHaveBeenCalledOnce();
      }
      expect(fetchMock).toHaveBeenCalledTimes(denied ? 5 : 10);
    },
  );

  const first = object(1);
  const second = object(2);
  const items = [
    evidenceItem(first, { instrument, consent }),
    evidenceItem(second),
  ];
  const validPage = evidencePage(items);

  it.each([
    ["company", { company_id: uuid(9) }],
    ["actor", { actor_id: uuid(9) }],
    ["grant ID", { membership_id: uuid(9) }],
    [
      "grant microseconds",
      { membership_updated_at: "2026-12-01T12:00:00.123457+00:00" },
    ],
    ["truncated items", { items: [items[0]] }],
    ["extra items", { items: [...items, items[0]] }],
    ["duplicate rows", { items: [items[0], items[0]] }],
    ["reordered rows", { items: [items[1], items[0]] }],
    [
      "substituted row",
      { items: [{ ...items[0], transaction_row_id: uuid(9) }, items[1]] },
    ],
    [
      "substituted OCF ID",
      { items: [{ ...items[0], transaction_id: second.ocf_id }, items[1]] },
    ],
    [
      "missing consent property",
      { items: [{ transaction_row_id: first.id, instrument }, items[1]] },
    ],
    [
      "document title",
      {
        items: [
          {
            ...items[0],
            instrument: { ...instrument, title: consentDocument.title },
          },
          items[1],
        ],
      },
    ],
    [
      "latest-version alias",
      {
        items: [
          {
            ...items[0],
            instrument: {
              document_id: instrument.document_id,
              document_version_id: "latest",
            },
          },
          items[1],
        ],
      },
    ],
    [
      "version assigned to another document",
      {
        items: [
          items[0],
          {
            ...items[1],
            consent: { ...instrument, document_id: consent.document_id },
          },
        ],
      },
    ],
    ["unexpected metadata", { details: "synthetic-private" }],
  ])("rejects a mismatched or ambiguous %s", async (_name, patch) => {
    queueLedger([first, second]);
    fetchMock.mockResolvedValueOnce(Response.json({ ...validPage, ...patch }));
    await expect(readWithEvidence()).rejects.toMatchObject({
      code: "unavailable",
      message: "The Equity ledger is unavailable.",
    });
    expect(verifyBearer).not.toHaveBeenCalled();
  });

  it.each([
    [
      "foreign row denied",
      () =>
        Response.json(
          { code: "P0002", details: "synthetic-private" },
          { status: 404 },
        ),
      "unavailable",
    ],
    [
      "unauthenticated",
      () => new Response(null, { status: 401 }),
      "unauthenticated",
    ],
    ["forbidden", () => new Response(null, { status: 403 }), "forbidden"],
    [
      "redirect",
      () => Response.redirect("https://other.synthetic.example"),
      "unavailable",
    ],
    [
      "partial HTTP success",
      () => Response.json(validPage, { status: 206 }),
      "unavailable",
    ],
    [
      "non-JSON mime",
      () => new Response(JSON.stringify(validPage)),
      "unavailable",
    ],
    [
      "truncated JSON",
      () =>
        new Response(JSON.stringify(validPage).slice(0, -1), {
          headers: { "Content-Type": "application/json" },
        }),
      "unavailable",
    ],
    [
      "incorrect content length",
      () => Response.json(validPage, { headers: { "Content-Length": "1" } }),
      "unavailable",
    ],
    [
      "oversized declared body",
      () =>
        Response.json(validPage, {
          headers: { "Content-Length": String(128 * 1024 + 1) },
        }),
      "unavailable",
    ],
    [
      "oversized streamed body",
      () =>
        new Response(JSON.stringify(validPage) + " ".repeat(128 * 1024), {
          headers: { "Content-Type": "application/json" },
        }),
      "unavailable",
    ],
    [
      "encoded body",
      () =>
        Response.json(validPage, { headers: { "Content-Encoding": "gzip" } }),
      "unavailable",
    ],
    [
      "duplicate escaped identity key",
      () =>
        new Response(
          JSON.stringify(validPage).replace(
            '"company_id":',
            '"company_id":"synthetic-private","company_\\u0069d":',
          ),
          { headers: { "Content-Type": "application/json" } },
        ),
      "unavailable",
    ],
  ] as const)(
    "rejects %s without returning partial evidence",
    async (_name, response, code) => {
      queueLedger([first, second]);
      fetchMock.mockResolvedValueOnce(response());
      await expect(readWithEvidence()).rejects.toMatchObject({ code });
      expect(verifyBearer).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["grant removed", [], "forbidden"],
    [
      "grant changed and restored",
      [{ ...grant, updated_at: "2026-12-01T12:00:00.123457+00:00" }],
      "changed",
    ],
  ] as const)(
    "rejects all loaded evidence when the %s across final Auth",
    async (_name, finalGrant, code) => {
      const finish = queueLedger([first, second]);
      fetchMock.mockResolvedValueOnce(Response.json(validPage));
      finish([...finalGrant]);
      await expect(readWithEvidence()).rejects.toMatchObject({ code });
      expect(verifyBearer).toHaveBeenCalledOnce();
    },
  );

  it.each([false, true])(
    "fails the complete snapshot on the last page (stalled: %s)",
    async (stalled) => {
      const rows = Array.from({ length: 251 }, (_, index) => object(index + 1));
      queueLedger(rows);
      fetchMock.mockResolvedValueOnce(
        Response.json(
          evidencePage(rows.slice(0, 250).map((row) => evidenceItem(row))),
        ),
      );
      if (!stalled) {
        fetchMock.mockResolvedValueOnce(Response.json(evidencePage([])));
        await expect(readWithEvidence()).rejects.toMatchObject({
          code: "unavailable",
        });
      } else {
        vi.useFakeTimers();
        fetchMock.mockImplementationOnce(() => new Promise(() => {}));
        const assertion = expect(readWithEvidence()).rejects.toMatchObject({
          code: "timeout",
        });
        await vi.advanceTimersByTimeAsync(10_000);
        await assertion;
        expect(fetchMock.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
      }
      expect(fetchMock).toHaveBeenCalledTimes(6);
      expect(verifyBearer).not.toHaveBeenCalled();
    },
  );

  it("aborts reading a stalled page body and returns the fixed cancellation error", async () => {
    const controller = new AbortController();
    let startBody!: () => void;
    const bodyStarted = new Promise<void>((resolve) => {
      startBody = resolve;
    });
    queueLedger([first, second]);
    fetchMock.mockResolvedValueOnce(
      new Response(
        new ReadableStream(
          {
            pull() {
              startBody();
              return new Promise(() => {});
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: { "Content-Type": "application/json" } },
      ),
    );
    const assertion = expect(
      readWithEvidence(controller.signal),
    ).rejects.toMatchObject({
      code: "unavailable",
      message: "The Equity ledger is unavailable.",
    });
    await bodyStarted;
    controller.abort(new Error("synthetic-private"));
    await assertion;
    expect(fetchMock.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
    expect(verifyBearer).not.toHaveBeenCalled();
  });
});
