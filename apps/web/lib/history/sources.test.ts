import type { ReviewResponse, WorkspaceScope } from "@opencharter/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getVaultSession } from "../auth/session";
import { readVaultTermReview } from "../vault/term-review";
import { readWorkspaceHistory } from "./index";
import { resolveWorkspaceHistorySources } from "./sources";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getVaultSession: vi.fn() }));
vi.mock("../vault/term-review", () => ({ readVaultTermReview: vi.fn() }));

const fetcher = vi.fn<typeof fetch>();
const session = vi.mocked(getVaultSession);
const review = vi.mocked(readVaultTermReview);
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = id(100);
const userId = id(101);
const actorId = id(102);
const documentId = id(103);
const original = id(104);
const head = id(105);
const decisionId = id(106);
const origin = "http://127.0.0.1:54321";
const first = "2028-03-01T00:00:00.000001Z";
const second = "2028-03-01T00:00:00.000002Z";
const source = { document_id: documentId, document_version_id: original };
const recordPage = { companyId, userId, workspaceScope: "record" } as const;
const authorization = {
  status: "authorized",
  companyId,
  userId,
  bearer: "Bearer synthetic.history.session",
} as const;

function event(
  key: number,
  kind: string,
  payload: object,
  options: {
    workspaceScope?: WorkspaceScope;
    privileged?: boolean;
    time?: string;
  } = {},
) {
  return {
    id: id(key),
    company_id: companyId,
    workspace_scope: options.workspaceScope ?? "record",
    privileged: options.privileged ?? false,
    created_by: actorId,
    created_at: options.time ?? first,
    kind,
    payload,
  };
}

function creation(
  workspaceScope: WorkspaceScope = "record",
  privileged = false,
) {
  return event(
    1,
    "vault.document.created",
    {
      record_type: "document",
      record_id: documentId,
      before: null,
      source,
      after: {
        title: "Fictional document",
        folder: "formation",
        workspace_scope: workspaceScope,
        privileged,
        metadata_revision: 1,
        tags: [],
        latest_version: {
          company_id: companyId,
          ...source,
          version_number: 1,
          media_type: "application/pdf",
          size_bytes: 42,
          created_at: first,
          created_by: actorId,
        },
      },
    },
    { workspaceScope, privileged },
  );
}

async function history(
  rows: ReturnType<typeof event>[],
  workspaceScope: WorkspaceScope = "record",
  includePrivileged = false,
) {
  const membership = {
    id: id(110),
    company_id: companyId,
    user_id: userId,
    role: "admin",
    workspace_scopes: [],
    updated_at: first,
  };
  fetcher
    .mockResolvedValueOnce(Response.json([membership]))
    .mockResolvedValueOnce(
      Response.json(rows, {
        headers: {
          "Preference-Applied": "count=exact, timezone=UTC",
          "Content-Range": rows.length
            ? `0-${rows.length - 1}/${rows.length}`
            : "*/0",
        },
      }),
    )
    .mockResolvedValueOnce(Response.json([membership]));
  const result = await readWorkspaceHistory({
    companyId,
    workspaceScope,
    cutoff: second,
    includePrivileged,
  });
  fetcher.mockClear();
  return result;
}

function metadata(
  versionId = original,
  {
    parent = documentId,
    tenant = companyId,
    workspaceScope = "record",
    privileged = false,
  }: {
    parent?: string;
    tenant?: string;
    workspaceScope?: WorkspaceScope;
    privileged?: boolean;
  } = {},
) {
  return {
    id: parent,
    company_id: tenant,
    workspace_scope: workspaceScope,
    privileged,
    title: "Fictional document metadata",
    folder: "formation",
    metadata_revision: 1,
    created_at: first,
    updated_at: second,
    tags: [],
    head: [
      { id: head, document_id: parent, company_id: tenant, version_number: 2 },
    ],
    versions: [
      {
        id: versionId,
        version_number: versionId === head ? 2 : 1,
        company_id: tenant,
        document_id: parent,
        media_type: "application/pdf",
        size_bytes: 42,
        created_at: first,
        created_by: actorId,
      },
    ],
  };
}

function requestAt(index: number) {
  const [input, init] = fetcher.mock.calls[index];
  return { url: new URL(String(input)), init };
}

function link(versionId: string, parent = documentId, prefix = "") {
  return { versionId, href: `${prefix}/vault/${parent}/versions/${versionId}` };
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-test-key");
  vi.stubGlobal("fetch", fetcher);
  session.mockResolvedValue({ ...authorization, expiry: Date.now() + 60_000 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("checks both charter and bylaws snapshots once per version, using the recorded parent when known", async () => {
  const before = {
    jurisdiction: "US-DE",
    formation_date: "2028-02-29",
    registered_agent: null,
    charter_document_version_id: original,
    bylaws_document_version_id: id(120),
  };
  const after = {
    ...before,
    charter_document_version_id: id(121),
    bylaws_document_version_id: id(122),
  };
  const payload = { record_type: "company_profile", record_id: companyId };
  const result = await history([
    event(1, "record.company_profile.created", {
      ...payload,
      before: null,
      after: before,
      source: {
        ...source,
        document_version_id: id(999),
      },
    }),
    event(
      2,
      "record.company_profile.updated",
      { ...payload, before, after, source },
      { time: second },
    ),
  ]);

  for (const versionId of [original, id(120), id(121), id(122)]) {
    // The old bylaws were removed from the visible vault. Other versions remain accessible.
    fetcher.mockResolvedValueOnce(
      Response.json(versionId === id(120) ? [] : [metadata(versionId)]),
    );
  }
  await expect(
    resolveWorkspaceHistorySources(result, { ...recordPage, eventId: id(2) }),
  ).resolves.toEqual([link(original), link(id(121)), link(id(122))]);
  expect(fetcher).toHaveBeenCalledTimes(4);
  for (const [index, versionId] of [
    original,
    id(120),
    id(121),
    id(122),
  ].entries()) {
    const { url, init } = requestAt(index);
    expect(url.pathname).toBe("/rest/v1/documents");
    expect(url.searchParams.get("company_id")).toBe(`eq.${companyId}`);
    expect(url.searchParams.get("workspace_scope")).toBe("eq.record");
    expect(url.searchParams.get("versions.id")).toBe(`eq.${versionId}`);
    expect(url.searchParams.get("id")).toBe(
      index === 0 ? `eq.${documentId}` : null,
    );
    expect(init?.cache).toBe("no-store");
  }
  expect(review).not.toHaveBeenCalled();
});

it("checks the previous and appended versions from one selected vault event", async () => {
  const created = creation();
  const before = (await history([created])).vault.documents[0].state;
  const after = {
    ...before,
    latest_version: {
      ...before.latest_version,
      document_version_id: head,
      version_number: 2,
      created_at: second,
    },
  };
  const result = await history([
    created,
    event(
      2,
      "vault.document.version_appended",
      {
        record_type: "document",
        record_id: documentId,
        before,
        after,
        source: { ...source, document_version_id: head },
      },
      { time: second },
    ),
  ]);
  fetcher
    .mockResolvedValueOnce(Response.json([metadata(head)]))
    .mockResolvedValueOnce(Response.json([metadata(original)]));
  await expect(
    resolveWorkspaceHistorySources(result, { ...recordPage, eventId: id(2) }),
  ).resolves.toEqual([link(head), link(original)]);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(review).not.toHaveBeenCalled();
});

it("rejects mismatched history, invalid or absent event IDs and ambiguous event selection before reads", async () => {
  const result = await history([creation()]);
  const selection = { ...recordPage, eventId: id(1) };
  for (const input of [
    { ...selection, companyId: id(200) },
    { ...selection, workspaceScope: "legal" } as const,
    { ...selection, eventId: id(999) },
    { ...selection, eventId: { documentId, versionId: original } },
    { ...selection, userId: "invalid" },
  ]) {
    await expect(
      resolveWorkspaceHistorySources(result, input),
    ).resolves.toEqual([]);
  }
  for (const timeline of [
    [{ ...result.timeline[0], company_id: id(200) }],
    [{ ...result.vault.timeline[0], workspace_scope: "legal" } as const],
    [...result.timeline, ...result.timeline],
  ]) {
    await expect(
      resolveWorkspaceHistorySources({ ...result, timeline }, selection),
    ).resolves.toEqual([]);
  }
  expect(fetcher).not.toHaveBeenCalled();
  expect(review).not.toHaveBeenCalled();
});

it.each([{ companyId: id(200) }, { userId: id(200) }])(
  "reauthorizes the page user and company through T41 after a session change %#",
  async (changed) => {
    const result = await history([creation()]);
    session.mockResolvedValue({
      ...authorization,
      ...changed,
      expiry: Date.now() + 60_000,
    });
    await expect(
      resolveWorkspaceHistorySources(result, { ...recordPage, eventId: id(1) }),
    ).resolves.toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
  },
);

it.each(
  [
    [],
    [metadata(head)],
    [metadata(original, { parent: id(200) })],
    [metadata(original, { tenant: id(200) })],
    [metadata(original, { workspaceScope: "legal" })],
    [metadata(), metadata()],
    [
      {
        ...metadata(),
        versions: [...metadata().versions, ...metadata().versions],
      },
    ],
  ].map((rows) => ({ rows })),
)(
  "leaves denied, missing, mismatched or ambiguous version evidence unresolved %#",
  async ({ rows }) => {
    const result = await history([creation()]);
    fetcher.mockResolvedValueOnce(Response.json(rows));
    await expect(
      resolveWorkspaceHistorySources(result, { ...recordPage, eventId: id(1) }),
    ).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(review).not.toHaveBeenCalled();
  },
);

it("verifies privileged Legal history only when the current metadata read permits it", async () => {
  const result = await history([creation("legal", true)], "legal", true);
  const selection = {
    ...recordPage,
    workspaceScope: "legal",
    eventId: id(1),
  } as const;
  fetcher
    .mockResolvedValueOnce(
      Response.json([
        metadata(original, { workspaceScope: "legal", privileged: true }),
      ]),
    )
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(
      Response.json([metadata(original, { workspaceScope: "legal" })]),
    );
  await expect(
    resolveWorkspaceHistorySources(result, selection),
  ).resolves.toEqual([link(original, documentId, "/legal")]);
  await expect(
    resolveWorkspaceHistorySources(result, selection),
  ).resolves.toEqual([]);
  await expect(
    resolveWorkspaceHistorySources(result, selection),
  ).resolves.toEqual([]);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(review).not.toHaveBeenCalled();
});

it("verifies only the selected appointment's source", async () => {
  const appointment = event(1, "record.role_held.created", {
    record_type: "role_held",
    record_id: id(110),
    before: null,
    after: {
      person_id: id(120),
      kind: "officer",
      title: "Treasurer",
      starts_on: "2028-02-29",
      ends_on: null,
    },
    source,
  });
  const result = await history([appointment]);
  fetcher.mockResolvedValueOnce(Response.json([metadata()]));
  await expect(
    resolveWorkspaceHistorySources(result, { ...recordPage, eventId: id(1) }),
  ).resolves.toEqual([link(original)]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(review).not.toHaveBeenCalled();
});

it("resolves the recorded Compliance completion evidence under Compliance RLS", async () => {
  const before = {
    title: "Review fictional records",
    kind: "deadline",
    cadence: null,
    due_on: "2028-03-02",
    owner_id: userId,
    status: "open",
    source_type: "manual",
    rule_reference: "Example rule",
    source_citation: "Fictional handbook",
    last_reviewed_on: "2028-02-29",
    evidence_document_id: null,
    evidence_document_version_id: null,
    completed_at: null,
    completed_by: null,
    revision: 1,
  };
  const payload = { record_type: "obligation", record_id: id(120) };
  const workspaceScope = "compliance";
  const result = await history(
    [
      event(
        1,
        "compliance.obligation.created",
        { ...payload, before: null, after: before, source: null },
        { workspaceScope },
      ),
      event(
        2,
        "compliance.obligation.completed",
        {
          ...payload,
          before,
          source,
          after: {
            ...before,
            status: "completed",
            revision: 2,
            completed_at: second,
            completed_by: actorId,
            evidence_document_id: documentId,
            evidence_document_version_id: original,
          },
        },
        { workspaceScope, time: second },
      ),
    ],
    workspaceScope,
  );
  fetcher.mockResolvedValueOnce(
    Response.json([metadata(original, { workspaceScope })]),
  );
  await expect(
    resolveWorkspaceHistorySources(result, {
      ...recordPage,
      workspaceScope,
      eventId: id(1),
    }),
  ).resolves.toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
  await expect(
    resolveWorkspaceHistorySources(result, {
      ...recordPage,
      workspaceScope,
      eventId: id(2),
    }),
  ).resolves.toEqual([link(original, documentId, "/compliance")]);
  expect(requestAt(0).url.searchParams.get("workspace_scope")).toBe(
    "eq.compliance",
  );
  expect(requestAt(0).url.searchParams.get("id")).toBe(`eq.${documentId}`);
  expect(review).not.toHaveBeenCalled();
});

function decisionHistory() {
  return history([
    creation(),
    event(2, "vault.document.extraction_completed", {
      record_type: "document_extraction",
      record_id: original,
      source,
      before: { status: "running" },
      after: {
        status: "succeeded",
        text_status: "text",
        proposal_count: 1,
        page_count: 2,
        has_pdf: false,
      },
    }),
    event(
      3,
      "vault.document.term_decided",
      {
        record_type: "document_term_decision",
        record_id: decisionId,
        source,
        before: { status: "pending" },
        after: { proposal_index: 0, action: "correct" },
      },
      { time: second },
    ),
  ]);
}

const citation = { page: 2, start: 0, end: 9 };
const reviewed: Extract<ReviewResponse, { status: "ready" }> = {
  companyId,
  userId,
  documentId,
  versionId: original,
  page: 1,
  pageCount: 2,
  status: "ready",
  isCurrent: false,
  hasPdf: false,
  pageText: "Fictional content",
  proposalCount: 1,
  proposals: [
    {
      field: "party",
      source: { ...citation, quote: "Old value" },
      value: "Old value",
    },
  ],
  decisions: [
    {
      decisionId,
      proposalIndex: 0,
      actorId,
      action: "correct",
      reviewedValue: "New value",
      createdAt: second.replace("Z", "+00:00"),
    },
  ],
};

it("links a historical decision only after an audited review and returns only locators", async () => {
  const result = await decisionHistory();
  fetcher.mockResolvedValueOnce(Response.json([metadata()]));
  review.mockResolvedValueOnce({ ok: true, review: reviewed });
  await expect(
    resolveWorkspaceHistorySources(result, { ...recordPage, eventId: id(3) }),
  ).resolves.toEqual([{ ...link(original), citation }]);
  expect(review).toHaveBeenCalledExactlyOnceWith(
    { ...recordPage, documentId, versionId: original },
    1,
    expect.any(AbortSignal),
  );
});

it.each([
  { decisions: [] },
  { proposals: [] },
  { decisions: [{ ...reviewed.decisions[0], decisionId: id(200) }] },
  { decisions: [{ ...reviewed.decisions[0], proposalIndex: 1 }] },
  { decisions: [{ ...reviewed.decisions[0], actorId: userId }] },
  {
    decisions: [
      {
        ...reviewed.decisions[0],
        action: "confirm" as const,
        reviewedValue: "Old value",
      },
    ],
  },
  { decisions: [{ ...reviewed.decisions[0], createdAt: first }] },
])(
  "leaves incomplete or mismatched decision provenance unlinked %#",
  async (changes) => {
    const result = await decisionHistory();
    fetcher.mockResolvedValueOnce(Response.json([metadata()]));
    review.mockResolvedValueOnce({
      ok: true,
      review: { ...reviewed, ...changes },
    });
    await expect(
      resolveWorkspaceHistorySources(result, { ...recordPage, eventId: id(3) }),
    ).resolves.toEqual([]);
  },
);

it("skips the audited decision read when access was lost and suppresses audit denials", async () => {
  const result = await decisionHistory();
  const selection = { ...recordPage, eventId: id(3) };
  fetcher.mockResolvedValueOnce(Response.json([]));
  await expect(
    resolveWorkspaceHistorySources(result, selection),
  ).resolves.toEqual([]);
  expect(review).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(Response.json([metadata()]));
  review.mockResolvedValueOnce({ ok: false, code: "forbidden" });
  await expect(
    resolveWorkspaceHistorySources(result, selection),
  ).resolves.toEqual([]);
});

it("honors caller cancellation before any metadata or audited read", async () => {
  const result = await decisionHistory();
  await expect(
    resolveWorkspaceHistorySources(
      result,
      { ...recordPage, eventId: id(3) },
      AbortSignal.abort(),
    ),
  ).resolves.toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
  expect(review).not.toHaveBeenCalled();
});

it("enforces a shared selection deadline and never starts an audit after expiry", async () => {
  const result = await decisionHistory();
  vi.useFakeTimers();
  fetcher.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 11_000));
    return Response.json([metadata()]);
  });
  const pending = resolveWorkspaceHistorySources(result, {
    ...recordPage,
    eventId: id(3),
  });
  await vi.advanceTimersByTimeAsync(10_001);
  await expect(pending).resolves.toEqual([]);
  expect(requestAt(0).init?.signal?.aborted).toBe(true);
  expect(review).not.toHaveBeenCalled();
});

it("aborts an in-flight audit at the shared deadline after metadata succeeds", async () => {
  const result = await decisionHistory();
  vi.useFakeTimers();
  fetcher.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    return Response.json([metadata()]);
  });
  review.mockImplementationOnce(
    (_target, _page, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener(
          "abort",
          () => resolve({ ok: false, code: "unavailable" }),
          { once: true },
        );
      }),
  );

  const pending = resolveWorkspaceHistorySources(result, {
    ...recordPage,
    eventId: id(3),
  });
  await vi.advanceTimersByTimeAsync(5_999);
  expect(review).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(review).toHaveBeenCalledOnce();
  const auditSignal = review.mock.calls[0][2];

  await vi.advanceTimersByTimeAsync(3_999);
  expect(auditSignal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(auditSignal?.aborted).toBe(true);
  await expect(pending).resolves.toEqual([]);
});
