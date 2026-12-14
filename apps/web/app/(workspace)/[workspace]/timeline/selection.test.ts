import type { ReviewResponse } from "@opencharter/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getVaultSession } from "../../../../lib/auth/session";
import { readVaultTermReview } from "../../../../lib/vault/term-review";
import { selectWorkspaceHistoryEvent } from "./selection";

vi.mock("server-only", () => ({}));
vi.mock("../../../../lib/auth/session", () => ({ getVaultSession: vi.fn() }));
vi.mock("../../../../lib/vault/term-review", () => ({
  readVaultTermReview: vi.fn(),
}));

const upstream = vi.fn<typeof fetch>();
const session = vi.mocked(getVaultSession);
const review = vi.mocked(readVaultTermReview);
const id = (suffix: string) => `00000000-0000-4000-8000-000000000${suffix}`;
const companyId = id("a01");
const userId = id("a02");
const actorId = id("a03");
const documentId = id("bcd");
const versionId = id("def");
const decisionId = id("abc");
const auditTime = "2028-03-01T00:00:00.000001Z";
const decisionTime = "2028-03-01T00:00:00.000002Z";
const request = {
  companyId,
  workspaceScope: "legal",
  includePrivileged: true,
  cutoff: decisionTime,
} as const;
const membership = {
  id: id("a04"),
  company_id: companyId,
  user_id: userId,
  role: "counsel",
  workspace_scopes: ["legal"],
  updated_at: auditTime,
};
const recordedSource = {
  document_id: id("BCd"),
  document_version_id: id("dEF"),
};
const version = {
  document_id: documentId,
  company_id: companyId,
  version_number: 1,
  media_type: "application/pdf",
  size_bytes: 42,
  created_at: auditTime,
  created_by: actorId,
};
const document = {
  title: "Fictional agreement",
  workspace_scope: "legal",
  privileged: false,
  folder: "contracts",
  metadata_revision: 1,
  tags: [],
};
const event = {
  company_id: companyId,
  workspace_scope: "legal",
  privileged: false,
  created_by: actorId,
  created_at: auditTime,
};
const events = [
  {
    ...event,
    id: id("e01"),
    kind: "vault.document.created",
    payload: {
      record_type: "document",
      record_id: documentId,
      source: recordedSource,
      before: null,
      after: {
        ...document,
        latest_version: { ...version, ...recordedSource },
      },
    },
  },
  {
    ...event,
    id: id("e02"),
    kind: "vault.document.extraction_completed",
    payload: {
      record_type: "document_extraction",
      record_id: versionId,
      source: recordedSource,
      before: { status: "running" },
      after: {
        status: "succeeded",
        text_status: "text",
        proposal_count: 1,
        page_count: 2,
        has_pdf: false,
      },
    },
  },
  {
    ...event,
    id: id("e03"),
    kind: "vault.document.term_decided",
    created_at: decisionTime,
    payload: {
      record_type: "document_term_decision",
      record_id: id("AbC"),
      source: recordedSource,
      before: { status: "pending" },
      after: { proposal_index: 0, action: "confirm" },
    },
  },
];
const verifiedReview: ReviewResponse = {
  status: "ready",
  companyId,
  userId,
  documentId,
  versionId,
  page: 1,
  pageCount: 2,
  isCurrent: true,
  hasPdf: false,
  pageText: "Fictional content",
  proposalCount: 1,
  proposals: [
    {
      field: "party",
      value: "Fictional party",
      source: { page: 2, start: 0, end: 15, quote: "Fictional party" },
    },
  ],
  decisions: [
    {
      decisionId,
      proposalIndex: 0,
      actorId,
      action: "confirm",
      reviewedValue: "Fictional party",
      createdAt: decisionTime,
    },
  ],
};

function auth() {
  return {
    status: "authorized",
    companyId,
    userId,
    bearer: "Bearer synthetic.history.session",
    expiry: Date.now() + 60_000,
  } as const;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function select(eventId = id("e03")) {
  const form = new FormData();
  form.set("eventId", eventId);
  return selectWorkspaceHistoryEvent(request, form);
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-test-key");
  vi.stubGlobal("fetch", upstream);
  session.mockResolvedValue(auth());
  upstream
    .mockResolvedValueOnce(Response.json([membership]))
    .mockResolvedValueOnce(
      Response.json(events, {
        headers: {
          "Preference-Applied": "count=exact, timezone=UTC",
          "Content-Range": "0-2/3",
        },
      }),
    )
    .mockResolvedValueOnce(Response.json([membership]))
    .mockResolvedValueOnce(
      Response.json([
        {
          ...document,
          id: documentId,
          company_id: companyId,
          created_at: auditTime,
          updated_at: decisionTime,
          head: [
            {
              id: versionId,
              company_id: companyId,
              document_id: documentId,
              version_number: 1,
            },
          ],
          versions: [{ ...version, id: versionId }],
        },
      ]),
    );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  ["revoked membership", []],
  ["revoked workspace", [{ ...membership, workspace_scopes: [] }]],
  ["revoked privilege", [{ ...membership, role: "member" }]],
  [
    "restored access with a new revision",
    [{ ...membership, updated_at: decisionTime }],
  ],
  [
    "restored access with a replacement grant",
    [{ ...membership, id: id("a05") }],
  ],
])(
  "withholds selected details after %s during source resolution",
  async (_label, finalRows) => {
    const started = deferred<void>();
    const source = deferred<Awaited<ReturnType<typeof readVaultTermReview>>>();
    review.mockImplementationOnce(() => {
      started.resolve();
      return source.promise;
    });

    const pending = select();
    await expect(
      Promise.race([started.promise, pending]),
    ).resolves.toBeUndefined();
    // Keep the original grant through both history authorization checks.
    expect(upstream).toHaveBeenCalledTimes(4);
    upstream.mockResolvedValueOnce(Response.json(finalRows));
    source.resolve(
      finalRows.length === 0
        ? { ok: false, code: "forbidden" }
        : { ok: true, review: verifiedReview },
    );

    await expect(pending).resolves.toBe("unavailable");
    expect(upstream).toHaveBeenCalledTimes(5);
    const [input, init] = upstream.mock.calls[4];
    const url = new URL(String(input));
    expect(url.pathname).toBe("/rest/v1/memberships");
    expect(url.searchParams.get("company_id")).toBe(`eq.${companyId}`);
    expect(url.searchParams.get("user_id")).toBe(`eq.${userId}`);
    expect(init?.cache).toBe("no-store");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  },
);

it.each([{ userId: id("a06") }, { companyId: id("a07") }])(
  "withholds details if the verified session changes during source resolution (%j)",
  async (patch) => {
    review.mockImplementationOnce(async () => {
      session.mockResolvedValueOnce({ ...auth(), ...patch });
      return { ok: true, review: verifiedReview };
    });
    await expect(select()).resolves.toBe("unavailable");
    expect(upstream).toHaveBeenCalledTimes(4);
  },
);

it("returns exact decision and source links for mixed-case UUIDs using the recorded display value", async () => {
  upstream.mockResolvedValueOnce(Response.json([membership]));
  review.mockResolvedValueOnce({ ok: true, review: verifiedReview });
  const versionPath = `/legal/vault/${documentId}/versions/${versionId}`;

  await expect(select(id("E03"))).resolves.toMatchObject({
    event: {
      title: "Term review decision recorded",
      recordId: id("AbC"),
      actorId,
    },
    sourceVersionId: recordedSource.document_version_id,
    sourceAvailable: true,
    sourceLinks: [
      {
        href: `${versionPath}?page=2&decision=${decisionId}`,
        label: "Open decision source on page 2",
      },
    ],
  });
  expect(review).toHaveBeenCalledExactlyOnceWith(
    { companyId, userId, workspaceScope: "legal", documentId, versionId },
    1,
    expect.any(AbortSignal),
  );
});

it("identifies both appointments when their edit times and displayed changes match", async () => {
  const recordMembership = {
    ...membership,
    role: "member",
    workspace_scopes: ["record"],
  };
  const appointments = [
    {
      recordId: id("Aa1"),
      personId: id("b01"),
      added: id("c01"),
      ended: id("d01"),
    },
    {
      recordId: id("aa2"),
      personId: id("b02"),
      added: id("c02"),
      ended: id("d02"),
    },
  ];
  const historyEvents = appointments.flatMap(
    ({ recordId, personId, added, ended }) => {
      const open = {
        person_id: personId,
        kind: "director",
        title: "Fictional Director",
        starts_on: "2028-01-01",
        ends_on: null,
      };
      const payload = {
        record_type: "role_held",
        record_id: recordId,
        source: null,
      };
      const appointmentEvent = { ...event, workspace_scope: "record" };
      return [
        {
          ...appointmentEvent,
          id: added,
          kind: "record.role_held.created",
          payload: { ...payload, before: null, after: open },
        },
        {
          ...appointmentEvent,
          id: ended,
          created_at: decisionTime,
          kind: "record.role_held.updated",
          payload: {
            ...payload,
            before: open,
            after: { ...open, ends_on: "2028-02-29" },
          },
        },
      ];
    },
  );
  upstream.mockReset().mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === "/rest/v1/memberships")
      return Response.json([recordMembership]);
    expect(path).toBe("/rest/v1/events");
    return Response.json(historyEvents, {
      headers: {
        "Preference-Applied": "count=exact, timezone=UTC",
        "Content-Range": "0-3/4",
      },
    });
  });

  for (const { recordId, ended } of appointments) {
    const form = new FormData();
    form.set("eventId", ended);
    await expect(
      selectWorkspaceHistoryEvent(
        { companyId, workspaceScope: "record", cutoff: decisionTime },
        form,
      ),
    ).resolves.toMatchObject({
      event: {
        title: "Appointment updated",
        recordId,
        occurredAt: { iso: decisionTime },
      },
      changes: [
        {
          label: "End date",
          before: { text: "None" },
          after: { iso: "2028-02-29" },
        },
      ],
      sourceLinks: [],
    });
  }
});

it("returns the normalized version link and preserves its recorded display value", async () => {
  upstream.mockResolvedValueOnce(Response.json([membership]));

  await expect(select(id("e01"))).resolves.toMatchObject({
    event: { title: "Document added" },
    sourceVersionId: recordedSource.document_version_id,
    sourceAvailable: true,
    sourceLinks: [
      {
        href: `/legal/vault/${documentId}/versions/${versionId}`,
        label: "Open source version",
      },
    ],
  });
  expect(review).not.toHaveBeenCalled();
});

it("returns details without an inaccessible source when the original grant still authorizes history", async () => {
  upstream.mockResolvedValueOnce(Response.json([membership]));
  review.mockResolvedValueOnce({ ok: false, code: "forbidden" });
  await expect(select()).resolves.toMatchObject({
    event: { title: "Term review decision recorded" },
    changes: expect.arrayContaining([
      {
        label: "Review status",
        before: expect.anything(),
        after: expect.anything(),
      },
    ]),
    sourceVersionId: recordedSource.document_version_id,
    sourceAvailable: false,
    sourceLinks: [],
  });
});
