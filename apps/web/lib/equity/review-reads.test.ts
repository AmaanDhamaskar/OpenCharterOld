import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from "node:http";
import * as reviewContracts from "@opencharter/equity/server";
import {
  computeProposalIdentity,
  type ProposalReviewSummary,
} from "@opencharter/equity/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEquityWorkerSession } from "../auth/session";
import { recordEquityDecision } from "./decision-client";
import { recoverEquityPosting } from "./posting-status";
import { recoverEquityProposal } from "./proposal-recovery";
import {
  readPendingEquityPage,
  readPendingEquityProposal,
  recoverEquityDecision,
} from "./review-reads";
import { postEquityWorker } from "./transport";

const cookies = vi.hoisted(() =>
  vi.fn<() => { name: string; value: string }[]>(),
);
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: cookies, set: () => {} }),
}));
vi.mock("../auth/session", () => ({ getEquityWorkerSession: vi.fn() }));
vi.mock("./transport", () => ({ postEquityWorker: vi.fn() }));

const id = (value: number) =>
  `01000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const companyId = id(1);
const actorId = id(2);
const grant = {
  membership_id: id(3),
  membership_updated_at: "2026-12-14T09:00:01.000009+00:00",
};
const selection = {
  company_id: companyId,
  actor_id: actorId,
  expected_revision: "9007199254740993",
};
const identity = { ...selection, ...grant };
const bearer = "Bearer synthetic-caller-bearer";
const verify = vi.mocked(getEquityWorkerSession);
type Authorized = Extract<
  Awaited<ReturnType<typeof verify>>,
  { status: "authorized" }
>;
const session: Authorized = {
  status: "authorized",
  companyId,
  bearer,
  expiry: 0,
  verified: {
    user: {
      id: actorId,
      is_anonymous: false,
    } as Authorized["verified"]["user"],
    client: {} as Authorized["verified"]["client"],
  },
};
const membership = {
  company_id: companyId,
  user_id: actorId,
  id: grant.membership_id,
  updated_at: grant.membership_updated_at,
  role: "admin",
  workspace_scopes: [],
};
const proposedAt = "2026-12-14T09:00:02.999999+00:00";
const object = {
  id: "fictional-issuance",
  object_type: "TX_STOCK_ISSUANCE",
  date: "2026-12-14",
  security_id: "fictional-security",
  custom_id: "fictional-certificate",
  stakeholder_id: "fictional-holder",
  stock_class_id: "fictional-common",
  share_price: { amount: "1.2300", currency: "USD" },
  quantity: "9007199254740993.1250",
  stock_legend_ids: [],
  security_law_exemptions: [],
};
const evidence = [
  {
    transaction_id: object.id,
    kind: "instrument",
    document_id: id(4),
    document_version_id: id(5),
  },
];
const computed = computeProposalIdentity({
  companyId,
  requestId: id(10),
  submissionId: id(20),
  actorId: id(30),
  membershipId: id(31),
  membershipUpdatedAt: "2026-12-14T09:00:00.123456+00:00",
  proposedAt,
  expectedRevision: selection.expected_revision,
  intent: "post_native",
  objects: [object],
  evidence,
  importContext: null,
});
if (!computed.ok) throw new Error("Invalid synthetic proposal");
const summary: ProposalReviewSummary = {
  company_id: companyId,
  expected_revision: selection.expected_revision,
  request_id: id(10),
  submission_id: id(20),
  proposed_by: id(30),
  proposer_membership_id: id(31),
  proposer_membership_updated_at: "2026-12-14T09:00:00.123456+00:00",
  proposed_at: proposedAt,
  source: "native",
  intent: "post_native",
  batch_size: 1,
  batch_sha256: computed.value.batchSha256,
  review_sha256: computed.value.reviewSha256,
};
const detail = {
  ...identity,
  ...summary,
  objects: [object],
  evidence,
  evidence_count: 1,
  import_context: null,
};
const attempt = {
  ...identity,
  intent: summary.intent,
  request_id: summary.request_id,
  review_sha256: summary.review_sha256,
  decision: "approve",
  decision_id: id(32),
};
const receipt = { ...attempt, decided_at: "2026-12-14T09:00:03.123456+00:00" };
const pageRpc = "/rest/v1/rpc/list_pending_equity_proposals";
const detailRpc = "/rest/v1/rpc/read_pending_equity_proposal";
const decisionRpc = "/rest/v1/rpc/record_equity_decision";
const recoveryRpc = "/rest/v1/rpc/read_equity_decision_status";
const requests: {
  url?: string;
  method?: string;
  headers: IncomingMessage["headers"];
  body: string;
}[] = [];
let server: ReturnType<typeof createServer>;
let origin: string;
type Handler = (response: ServerResponse) => void;
let replies: Handler[];

function json(
  value: unknown,
  status = 200,
  headers?: OutgoingHttpHeaders,
): Handler {
  return (response) =>
    response
      .writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        ...headers,
      })
      .end(JSON.stringify(value));
}

function postgrestError(code: string) {
  return {
    code,
    message: "synthetic diagnostic with https://invalid.example/fixture",
    details: null,
    hint: null,
  };
}

function page(items: ProposalReviewSummary[], more = false) {
  return json({ ...identity, items, item_count: items.length, has_more: more });
}

beforeEach(async () => {
  vi.resetAllMocks();
  requests.length = 0;
  replies = [];
  verify.mockResolvedValue({ ...session, expiry: Date.now() + 60_000 });
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request as AsyncIterable<Buffer>)
      chunks.push(chunk);
    requests.push({
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: Buffer.concat(chunks).toString("utf8"),
    });
    (replies.shift() ?? json(null, 500))(response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test listener");
  origin = `http://127.0.0.1:${address.port}`;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-public-key");
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const liveGrant = () => json([membership]);
function setSessionCookie() {
  const expiry = Math.floor(Date.now() / 1_000) + 3_600;
  const header = Buffer.from('{"alg":"HS256"}').toString("base64url");
  const claims = Buffer.from(
    JSON.stringify({ role: "authenticated", exp: expiry }),
  ).toString("base64url");
  const accessToken = `${header}.${claims}.fixture`;
  const cookie = Buffer.from(
    JSON.stringify({
      access_token: accessToken,
      refresh_token: "synthetic-refresh-token",
      expires_at: expiry,
      user: { id: actorId },
    }),
  ).toString("base64url");
  cookies.mockReturnValue([
    { name: "sb-127-auth-token", value: `base64-${cookie}` },
  ]);
  return accessToken;
}

const rpcRequests = () =>
  requests.filter(({ url }) => url?.startsWith("/rest/v1/rpc/"));
const rpcScope = {
  p_company_id: companyId,
  p_membership_id: grant.membership_id,
  p_membership_updated_at: grant.membership_updated_at,
  p_expected_revision: selection.expected_revision,
};
const target = {
  p_request_id: summary.request_id,
  p_review_sha256: summary.review_sha256,
};

describe("pending Equity reviews", () => {
  it("continues across same-time UUIDs and distinct microseconds under the exact caller bearer", async () => {
    const sameTime = { ...summary, request_id: id(9), submission_id: id(21) };
    const earlier = {
      ...summary,
      request_id: id(11),
      submission_id: id(22),
      proposed_at: "2026-12-14T09:00:02.999998+00:00",
    };
    replies.push(
      liveGrant(),
      page([summary], true),
      liveGrant(),
      liveGrant(),
      page([sameTime, earlier]),
      liveGrant(),
    );
    const result = await readPendingEquityPage({ ...selection, limit: 1 });
    const before = { proposed_at: proposedAt, request_id: summary.request_id };
    expect(result.nextCursor).toEqual(before);
    const next = await readPendingEquityPage({ ...selection, grant, before });
    expect(next.value.items).toEqual([sameTime, earlier]);
    expect(next.nextCursor).toBeNull();
    expect(
      rpcRequests().map(({ method, url, body }) => ({
        method,
        url,
        body: JSON.parse(body),
      })),
    ).toEqual([
      { method: "POST", url: pageRpc, body: { ...rpcScope, p_limit: 1 } },
      {
        method: "POST",
        url: pageRpc,
        body: {
          ...rpcScope,
          p_limit: 25,
          p_before_proposed_at: proposedAt,
          p_before_request_id: id(10),
        },
      },
    ]);
    expect(
      requests.every(
        ({ headers }) =>
          headers.authorization === bearer &&
          headers.apikey === "synthetic-public-key" &&
          headers["cache-control"] === "no-store, no-cache",
      ),
    ).toBe(true);
    for (const request of requests.filter(({ method }) => method === "GET")) {
      const query = new URL(request.url ?? "", origin).searchParams;
      expect(query.get("company_id")).toBe(`eq.${companyId}`);
      expect(query.get("user_id")).toBe(`eq.${actorId}`);
    }
    expect(verify).toHaveBeenCalledTimes(4);
  });

  it("binds detail and returns only exact evidence identifiers and lossless OCF values", async () => {
    replies.push(liveGrant(), json(detail), liveGrant());
    const result = await readPendingEquityProposal({ identity, summary });
    expect(result.evidence).toEqual(evidence);
    expect(result.objects[0]?.quantity).toBe("9007199254740993.1250");
    expect(
      rpcRequests().map(({ url, body }) => [url, JSON.parse(body)]),
    ).toEqual([[detailRpc, { ...rpcScope, ...target }]]);
  });

  it.each([
    { actor_id: id(12) },
    { company_id: id(12) },
    { batch_sha256: "ab".repeat(32) },
    { review_sha256: "ab".repeat(32) },
    { submission_id: id(12) },
    { objects: [] },
    { evidence: [] },
    { evidence: [{ ...evidence[0], document_version_id: id(12) }] },
    { evidence: [{ ...evidence[0], url: "https://invalid.example/fixture" }] },
    {
      evidence: [
        {
          ...evidence[0],
          document_version_id: "https://invalid.example/fixture",
        },
      ],
    },
  ])("rejects substituted or incomplete detail %#", async (substitution) => {
    replies.push(liveGrant(), json({ ...detail, ...substitution }));
    await expect(
      readPendingEquityProposal({ identity, summary }),
    ).rejects.toMatchObject({
      code: "unavailable",
      message: "Equity review is unavailable.",
    });
  });

  it("rejects an overlapping continuation or a partial page", async () => {
    const before = { proposed_at: proposedAt, request_id: summary.request_id };
    replies.push(
      liveGrant(),
      page([summary]),
      liveGrant(),
      json({ ...identity, items: [], item_count: 1, has_more: false }),
    );
    await expect(
      readPendingEquityPage({ ...selection, grant, before }),
    ).rejects.toMatchObject({ code: "unavailable" });
    await expect(readPendingEquityPage(selection)).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it.each([
    { company_id: id(12) },
    { actor_id: id(12) },
    {
      grant: {
        ...grant,
        membership_updated_at: "2026-12-14T09:00:01.000008+00:00",
      },
    },
    { grant: { ...grant, membership_id: id(12) } },
  ])(
    "denies selection outside the active administrator grant %#",
    async (substitution) => {
      replies.push(liveGrant());
      await expect(
        readPendingEquityPage({ ...selection, ...substitution }),
      ).rejects.toMatchObject({ code: "forbidden" });
      expect(rpcRequests()).toHaveLength(0);
    },
  );

  it.each([
    { role: "member", workspace_scopes: ["equity"] },
    { company_id: id(12) },
    { user_id: id(12) },
    { id: id(12) },
    { updated_at: "2026-12-14T09:00:01.000008+00:00" },
  ])(
    "revalidates the grant before returning review data %#",
    async (substitution) => {
      replies.push(
        liveGrant(),
        page([]),
        json([{ ...membership, ...substitution }]),
      );
      await expect(readPendingEquityPage(selection)).rejects.toMatchObject({
        code: "forbidden",
      });
      expect(verify).toHaveBeenCalledTimes(2);
    },
  );

  it("rejects bearer rotation and session revocation after dispatch", async () => {
    const current = { ...session, expiry: Date.now() + 60_000 };
    verify
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce({
        ...current,
        bearer: "Bearer synthetic-replacement",
      })
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce({ status: "unauthenticated" });
    replies.push(liveGrant(), page([]), liveGrant(), page([]));
    for (let index = 0; index < 2; index++) {
      await expect(readPendingEquityPage(selection)).rejects.toMatchObject({
        code: "unauthenticated",
      });
    }
  });

  it("preserves fixed denial and changed-ledger outcomes", async () => {
    const changed = postgrestError("P0002");
    replies.push(
      liveGrant(),
      json(changed, 500),
      liveGrant(),
      json(changed, 500),
      liveGrant(),
      json(postgrestError("42501"), 403),
    );
    const expected = {
      code: "changed",
      message:
        "The Equity review is unavailable or has changed. Reload and try again.",
    };
    await expect(readPendingEquityPage(selection)).rejects.toMatchObject(
      expected,
    );
    await expect(
      readPendingEquityProposal({ identity, summary }),
    ).rejects.toMatchObject(expected);
    await expect(
      readPendingEquityProposal({ identity, summary }),
    ).rejects.toMatchObject({
      code: "forbidden",
      message: "Equity review access was denied.",
    });
  });

  it("rejects bad inputs before transport", async () => {
    const before = { proposed_at: proposedAt, request_id: summary.request_id };
    await expect(
      readPendingEquityPage({ ...selection, before }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      readPendingEquityPage({ ...selection, expected_revision: 2 }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      readPendingEquityProposal({
        identity,
        summary: { ...summary, company_id: id(12) },
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(verify).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });
});

describe("historical Equity decision recovery", () => {
  it.each(["approve", "reject"])(
    "returns a matching historical %s for the original revision",
    async (decision) => {
      replies.push(liveGrant(), json({ ...receipt, decision }), liveGrant());
      await expect(
        recoverEquityDecision({ ...attempt, decision }),
      ).resolves.toEqual({
        status: "historical",
        receipt: { ...receipt, decision },
      });
      expect(
        rpcRequests().map(({ url, body }) => [url, JSON.parse(body)]),
      ).toEqual([[recoveryRpc, { ...rpcScope, ...target }]]);
    },
  );

  it.each([
    { decision: "reject" },
    { decision_id: id(33) },
    { actor_id: id(12) },
    { expected_revision: "9007199254740994" },
    { intent: "import_ocf" },
  ])("leaves an unmatched decision unconfirmed %#", async (substitution) => {
    replies.push(liveGrant(), json({ ...receipt, ...substitution }));
    await expect(recoverEquityDecision(attempt)).rejects.toMatchObject({
      code: "uncertain",
      message: "The Equity decision remains unconfirmed.",
    });
  });

  it("leaves a missing or unavailable receipt unconfirmed", async () => {
    replies.push(
      liveGrant(),
      json(postgrestError("P0002"), 500),
      liveGrant(),
      json({}, 503),
    );
    await expect(recoverEquityDecision(attempt)).rejects.toMatchObject({
      code: "uncertain",
    });
    await expect(recoverEquityDecision(attempt)).rejects.toMatchObject({
      code: "uncertain",
    });
    expect(rpcRequests()).toHaveLength(2);
  });
});

describe("Equity review transport", () => {
  it.each([
    [404, postgrestError("PGRST202")],
    [500, postgrestError("XX000")],
    [404, postgrestError("P0002")],
    [500, { ...postgrestError("P0002"), details: {} }],
    [500, { ...postgrestError("P0002"), details: "x".repeat(2 * 1024) }],
  ])(
    "rejects an unrelated or invalid RPC failure %#",
    async (status, error) => {
      replies.push(liveGrant(), json(error, status));
      await expect(readPendingEquityPage(selection)).rejects.toMatchObject({
        code: "unavailable",
        message: "Equity review is unavailable.",
      });
    },
  );

  it("rejects redirects, partial or truncated responses and oversized chunked streams", async () => {
    replies.push(
      liveGrant(),
      (response) =>
        response.writeHead(302, { Location: `${origin}/redirected` }).end(),
      liveGrant(),
      json({ ...identity, items: [], item_count: 0, has_more: false }, 206),
      liveGrant(),
      (response) => {
        const body = JSON.stringify({
          ...identity,
          items: [],
          item_count: 0,
          has_more: false,
        });
        response
          .writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body) + 1,
            Connection: "close",
          })
          .end(body);
      },
      liveGrant(),
      (response) => {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.write("x".repeat(48 * 1024));
        response.end("x");
      },
    );
    for (let index = 0; index < 4; index++) {
      await expect(readPendingEquityPage(selection)).rejects.toMatchObject({
        code: "unavailable",
      });
    }
    expect(requests).toHaveLength(8);
  });

  it("observes pre-dispatch and in-flight cancellation", async () => {
    const cancelled = AbortSignal.abort(new Error("synthetic abort detail"));
    await expect(
      readPendingEquityPage(selection, cancelled),
    ).rejects.toMatchObject({
      code: "cancelled",
      message: "The Equity review request was cancelled.",
    });
    expect(verify).not.toHaveBeenCalled();
    const controller = new AbortController();
    replies.push(liveGrant(), () => controller.abort());
    await expect(
      readPendingEquityPage(selection, controller.signal),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(rpcRequests()).toHaveLength(1);
    expect(verify).toHaveBeenCalledOnce();
  });

  it("bounds stalled session verification and prevents late dispatch", async () => {
    vi.useFakeTimers();
    let unblock: ((value: Authorized) => void) | undefined;
    verify.mockImplementationOnce(
      () =>
        new Promise<Authorized>((resolve) => {
          unblock = resolve;
        }),
    );
    const result = expect(
      readPendingEquityPage(selection),
    ).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    unblock?.({ ...session, expiry: Date.now() + 60_000 });
    expect(verify.mock.calls[0]?.[0].aborted).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it("prevents membership dispatch when session verification crosses the deadline before the timer runs", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    verify.mockImplementationOnce(async () => {
      now = 10_000;
      return { ...session, expiry: Date.now() + 60_000 };
    });
    replies.push(liveGrant(), page([]), liveGrant());
    await expect(readPendingEquityPage(selection)).rejects.toMatchObject({
      code: "timeout",
    });
    expect(verify).toHaveBeenCalledOnce();
    expect(verify.mock.calls[0]?.[0].aborted).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it.each([1, 2])(
    "prevents further session dispatch when Auth response %i crosses the deadline before the timer runs",
    async (crossing) => {
      const actualSession =
        await vi.importActual<typeof import("../auth/session")>(
          "../auth/session",
        );
      verify.mockImplementationOnce(actualSession.getEquityWorkerSession);
      const accessToken = setSessionCookie();

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      let now = 0;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      let authRequests = 0;
      const fetcher = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (input) => {
          if (new URL(String(input)).pathname === "/auth/v1/user") {
            if (++authRequests === crossing) now = 10_000;
            return Response.json({ id: actorId, is_anonymous: false });
          }
          return Response.json(companyId);
        });

      await expect(readPendingEquityPage(selection)).rejects.toMatchObject({
        code: "timeout",
        message: "The Equity review request timed out.",
      });
      expect(
        fetcher.mock.calls.map(([input, init]) => [
          new URL(String(input)).pathname,
          new Headers(init?.headers).get("authorization"),
        ]),
      ).toEqual(
        Array.from({ length: crossing }, () => [
          "/auth/v1/user",
          `Bearer ${accessToken}`,
        ]),
      );
    },
  );

  it("discards the review page when Auth reports an anonymous caller on the recheck", async () => {
    const actualSession =
      await vi.importActual<typeof import("../auth/session")>(
        "../auth/session",
      );
    verify.mockImplementation(actualSession.getEquityWorkerSession);
    setSessionCookie();
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({ id: actorId, is_anonymous: false }),
      )
      .mockResolvedValueOnce(
        Response.json({ id: actorId, is_anonymous: false }),
      )
      .mockResolvedValueOnce(Response.json(companyId))
      .mockResolvedValueOnce(
        Response.json({ id: actorId, is_anonymous: true }),
      );
    replies.push(liveGrant(), page([summary]), liveGrant());
    await expect(readPendingEquityPage(selection)).rejects.toMatchObject({
      code: "unauthenticated",
      message: "Sign in to access Equity review.",
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(requests).toHaveLength(2);
  });

  it("prevents authority rechecks when synchronous response verification crosses the deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const parse = reviewContracts.parsePendingEquityPage;
    vi.spyOn(reviewContracts, "parsePendingEquityPage").mockImplementation(
      (...args) => {
        const parsed = parse(...args);
        now = 10_000;
        return parsed;
      },
    );
    replies.push(liveGrant(), page([]), liveGrant());
    await expect(readPendingEquityPage(selection)).rejects.toMatchObject({
      code: "timeout",
    });
    expect(verify).toHaveBeenCalledOnce();
    expect(verify.mock.calls[0]?.[0].aborted).toBe(true);
    expect(requests).toHaveLength(2);
  });
});

describe("explicit Equity decisions", () => {
  const input = { identity, summary, decision: "approve" };
  const expectedAttempt = {
    ...identity,
    intent: summary.intent,
    request_id: summary.request_id,
    review_sha256: summary.review_sha256,
    decision: input.decision,
  };
  const worker = vi.mocked(postEquityWorker);
  const command = {
    ...identity,
    command: "execute_approved",
    intent: summary.intent,
    request_id: summary.request_id,
    decision_id: receipt.decision_id,
    review_sha256: summary.review_sha256,
    batch_sha256: summary.batch_sha256,
  };
  const { command: operation, ...commandIdentity } = command;
  const postingReceipt = {
    ...commandIdentity,
    posting_id: id(40),
    ledger_revision: "9007199254740994",
    posted_at: "2026-12-14T09:00:04+00:00",
  };
  const setHeader = vi.fn();
  const currentSession = () => ({
    ...session,
    expiry: Date.now() + 60_000,
  });
  const decisionWrites = () =>
    requests.filter(({ url }) => url === decisionRpc);
  const pending = () => [liveGrant(), json(detail), liveGrant()];
  const scalar = (value: typeof receipt) =>
    json(value, 200, {
      "Content-Range": "0-0/*",
      "Content-Profile": "public",
    });
  function committed(value = receipt) {
    return [scalar(value), scalar(value), liveGrant()];
  }

  function allowWorkerMembership(row = membership) {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: () =>
        Object.assign(Promise.resolve({ data: row, error: null }), {
          setHeader,
        }),
    };
    const current = currentSession();
    verify.mockResolvedValue({
      ...current,
      verified: {
        ...current.verified,
        client: {
          from: () => query,
        } as unknown as Authorized["verified"]["client"],
      },
    });
  }

  it("binds one caller-authenticated write to the exact T57 command", async () => {
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    allowWorkerMembership();
    worker.mockResolvedValue(
      Buffer.from(
        JSON.stringify({ command: operation, receipt: postingReceipt }),
      ),
    );
    replies.push(...pending(), ...committed());

    await expect(recordEquityDecision(input)).resolves.toEqual({
      status: "recorded",
      receipt,
      posting: { status: "posted", receipt: postingReceipt },
    });

    const [pendingRead, write, confirmation] = rpcRequests();
    expect(rpcRequests().map(({ url }) => url)).toEqual([
      detailRpc,
      decisionRpc,
      recoveryRpc,
    ]);
    expect(pendingRead?.headers.authorization).toBe(bearer);
    expect(confirmation).toMatchObject({
      method: "POST",
      headers: {
        authorization: bearer,
        apikey: "synthetic-public-key",
        "cache-control": "no-store, no-cache",
      },
    });
    expect(JSON.parse(confirmation!.body)).toEqual({ ...rpcScope, ...target });
    expect(write).toMatchObject({
      method: "POST",
      headers: {
        authorization: bearer,
        apikey: "synthetic-public-key",
        "cache-control": "no-store, no-cache",
      },
    });
    expect(JSON.parse(write!.body)).toEqual({
      p_company_id: companyId,
      p_membership_id: grant.membership_id,
      p_membership_updated_at: grant.membership_updated_at,
      ...target,
      p_decision: "approve",
    });
    expect(verify).toHaveBeenCalledTimes(4);
    expect(setHeader).toHaveBeenCalledWith("Authorization", bearer);
    expect(worker).toHaveBeenCalledTimes(1);
    const [[endpoint, authorization, bytes]] = worker.mock.calls;
    expect(endpoint.href).toBe(`${origin}/equity`);
    expect(authorization).toBe(bearer);
    expect(JSON.parse(Buffer.from(bytes).toString("utf8"))).toEqual(command);
  });

  it("records rejection without a posting request", async () => {
    const rejected = { ...receipt, decision: "reject" };
    replies.push(...pending(), ...committed(rejected));
    await expect(
      recordEquityDecision({ ...input, decision: "reject" }),
    ).resolves.toEqual({
      status: "recorded",
      receipt: rejected,
      posting: { status: "not_requested" },
    });
    expect(decisionWrites()).toHaveLength(1);
    expect(JSON.parse(decisionWrites()[0]!.body).p_decision).toBe("reject");
    expect(rpcRequests().map(({ url }) => url)).toEqual([
      detailRpc,
      decisionRpc,
      recoveryRpc,
    ]);
    expect(worker).not.toHaveBeenCalled();
  });

  it.each(["approve", "reject"])(
    "leaves a rolled-back %s unconfirmed even with a matching acknowledgement",
    async (decision) => {
      vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
      allowWorkerMembership();
      replies.push(
        ...pending(),
        scalar({ ...receipt, decision }),
        json(postgrestError("P0002"), 500),
      );

      await expect(
        recordEquityDecision({ ...input, decision }),
      ).resolves.toEqual({
        status: "unconfirmed",
        attempt: {
          ...expectedAttempt,
          decision,
          decision_id: receipt.decision_id,
        },
      });
      expect(rpcRequests().map(({ url }) => url)).toEqual([
        detailRpc,
        decisionRpc,
        recoveryRpc,
      ]);
      expect(worker).not.toHaveBeenCalled();
    },
  );

  it.each([{ decision_id: id(199) }, { decision: "reject" }])(
    "leaves a different committed decision unconfirmed %j",
    async (swap) => {
      vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
      allowWorkerMembership();
      replies.push(
        ...pending(),
        scalar(receipt),
        scalar({ ...receipt, ...swap }),
      );

      await expect(recordEquityDecision(input)).resolves.toEqual({
        status: "unconfirmed",
        attempt: { ...expectedAttempt, decision_id: receipt.decision_id },
      });
      expect(rpcRequests().map(({ url }) => url)).toEqual([
        detailRpc,
        decisionRpc,
        recoveryRpc,
      ]);
      expect(worker).not.toHaveBeenCalled();
    },
  );

  it("leaves confirmation unconfirmed if the original administrator grant changed", async () => {
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    allowWorkerMembership();
    replies.push(
      ...pending(),
      scalar(receipt),
      scalar(receipt),
      json([{ ...membership, role: "member" }]),
    );

    await expect(recordEquityDecision(input)).resolves.toEqual({
      status: "unconfirmed",
      attempt: { ...expectedAttempt, decision_id: receipt.decision_id },
    });
    expect(decisionWrites()).toHaveLength(1);
    expect(worker).not.toHaveBeenCalled();
  });

  it.each([
    ["actor", { actor_id: id(199) }, "forbidden"],
    ["tenant", { company_id: id(199) }, "invalid_request"],
    ["grant", { membership_id: id(199) }, "forbidden"],
    [
      "grant version",
      { membership_updated_at: "2026-12-14T09:00:01.000008+00:00" },
      "forbidden",
    ],
  ])("denies a swapped %s before recording", async (_name, swap, code) => {
    replies.push(liveGrant());
    await expect(
      recordEquityDecision({ ...input, identity: { ...identity, ...swap } }),
    ).rejects.toMatchObject({ code });
    expect(decisionWrites()).toHaveLength(0);
    expect(worker).not.toHaveBeenCalled();
  });

  it.each([
    { expected_revision: "9007199254740992" },
    { request_id: id(199) },
    { intent: "import_ocf", source: "external" },
    { batch_sha256: "f".repeat(64) },
    { review_sha256: "f".repeat(64) },
  ])("binds the pending detail to the reviewed metadata %j", async (swap) => {
    replies.push(liveGrant(), json({ ...detail, ...swap }));
    await expect(recordEquityDecision(input)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(decisionWrites()).toHaveLength(0);
    expect(worker).not.toHaveBeenCalled();
  });

  it("requires a choice and blocks stale authority after the pending read", async () => {
    await expect(
      recordEquityDecision({ identity, summary }),
    ).rejects.toMatchObject({
      code: "invalid_request",
    });
    replies.push(
      liveGrant(),
      json(detail),
      json([{ ...membership, role: "member" }]),
    );
    await expect(recordEquityDecision(input)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(decisionWrites()).toHaveLength(0);
    expect(worker).not.toHaveBeenCalled();
  });

  it.each([
    [403, "42501", "forbidden"],
    [500, "P0002", "changed"],
  ])(
    "reports a validated database refusal with fixed diagnostics",
    async (status, sqlState, code) => {
      replies.push(...pending(), json(postgrestError(sqlState), status));
      await expect(recordEquityDecision(input)).rejects.toMatchObject({
        code,
        message:
          status === 403
            ? "Equity review access was denied."
            : "The Equity review is unavailable or has changed. Reload and try again.",
      });
      expect(decisionWrites()).toHaveLength(1);
      expect(worker).not.toHaveBeenCalled();
    },
  );

  it.each([
    { company_id: id(199) },
    { actor_id: id(199) },
    { membership_id: id(199) },
    { membership_updated_at: "2026-12-14T09:00:01.000008+00:00" },
    { expected_revision: "9007199254740992" },
    { request_id: id(199) },
    { intent: "import_ocf" },
    { review_sha256: "f".repeat(64) },
    { decision: "reject" },
    { batch_sha256: summary.batch_sha256 },
  ])("never executes from a substituted write receipt %j", async (swap) => {
    replies.push(...pending(), json({ ...receipt, ...swap }));
    await expect(recordEquityDecision(input)).resolves.toEqual({
      status: "unconfirmed",
      attempt: expectedAttempt,
    });
    expect(decisionWrites()).toHaveLength(1);
    expect(worker).not.toHaveBeenCalled();
  });

  it.each(["approve", "reject"])(
    "recovers a lost %s receipt by an exact historical read",
    async (decision) => {
      replies.push(...pending(), (response) => response.destroy());
      const result = await recordEquityDecision({ ...input, decision });
      expect(result.status).toBe("unconfirmed");
      if (result.status !== "unconfirmed")
        throw new Error("Missing recovery input");
      expect(result.attempt).toEqual({ ...expectedAttempt, decision });

      const historical = { ...receipt, decision };
      replies.push(liveGrant(), json(historical), liveGrant());
      await expect(recoverEquityDecision(result.attempt)).resolves.toEqual({
        status: "historical",
        receipt: historical,
      });
      expect(rpcRequests().map(({ url }) => url)).toEqual([
        detailRpc,
        decisionRpc,
        recoveryRpc,
      ]);
      expect(JSON.parse(rpcRequests()[2]!.body)).toEqual({
        ...rpcScope,
        ...target,
      });
      expect(worker).not.toHaveBeenCalled();
    },
  );

  it.each([
    json(postgrestError("23505"), 409),
    json(postgrestError("SYNTHETIC_PROXY_ERROR"), 403),
    json({ synthetic: "x".repeat(2048) }),
    json({ synthetic: "redirect" }, 307),
    json(receipt, 206, { "Content-Range": "0-0/*" }),
    json(receipt, 200, { "Content-Range": "0-0/2" }),
    json(receipt, 200, { "Content-Range": ["0-0/*", "0-0/*"] }),
    (response: ServerResponse) =>
      response
        .writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": 2048,
        })
        .end(JSON.stringify(receipt)),
  ])(
    "leaves a failed or ambiguous write unconfirmed without a retry",
    async (reply) => {
      replies.push(...pending(), reply);
      await expect(recordEquityDecision(input)).resolves.toMatchObject({
        status: "unconfirmed",
      });
      expect(rpcRequests().map(({ url }) => url)).toEqual([
        detailRpc,
        decisionRpc,
      ]);
      expect(worker).not.toHaveBeenCalled();
    },
  );

  it("distinguishes cancellation before and after the write dispatch", async () => {
    const cancellation = new AbortController();
    await expect(
      recordEquityDecision(input, AbortSignal.abort()),
    ).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(requests).toHaveLength(0);
    replies.push(...pending(), () => cancellation.abort());
    await expect(
      recordEquityDecision(input, cancellation.signal),
    ).resolves.toMatchObject({
      status: "unconfirmed",
    });
    expect(decisionWrites()).toHaveLength(1);
    expect(worker).not.toHaveBeenCalled();
  });

  it("leaves an acknowledged decision unconfirmed when the status read is cancelled", async () => {
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    allowWorkerMembership();
    const cancellation = new AbortController();
    replies.push(...pending(), scalar(receipt), () => cancellation.abort());

    await expect(
      recordEquityDecision(input, cancellation.signal),
    ).resolves.toEqual({
      status: "unconfirmed",
      attempt: { ...expectedAttempt, decision_id: receipt.decision_id },
    });
    expect(rpcRequests().map(({ url }) => url)).toEqual([
      detailRpc,
      decisionRpc,
      recoveryRpc,
    ]);
    expect(worker).not.toHaveBeenCalled();
  });

  it.each([
    { phase: "acknowledgement", parseCall: 1 },
    { phase: "commit confirmation", parseCall: 2 },
  ])("shares the decision deadline through $phase", async ({ parseCall }) => {
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    allowWorkerMembership();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = 0;
    let parses = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const parse = reviewContracts.parseEquityDecisionReceipt;
    vi.spyOn(reviewContracts, "parseEquityDecisionReceipt").mockImplementation(
      (...args) => {
        const verified = parse(...args);
        parses += 1;
        if (parses === parseCall) now = 10_000;
        return verified;
      },
    );
    replies.push(...pending(), ...committed());
    await expect(recordEquityDecision(input)).resolves.toMatchObject({
      status: "unconfirmed",
    });
    expect(parses).toBe(parseCall);
    expect(decisionWrites()).toHaveLength(1);
    expect(worker).not.toHaveBeenCalled();
  });

  it("keeps the verified decision when fresh execution authority is denied", async () => {
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    allowWorkerMembership({ ...membership, role: "member" });
    replies.push(...pending(), ...committed());
    await expect(recordEquityDecision(input)).resolves.toEqual({
      status: "recorded",
      receipt,
      posting: { status: "not_dispatched", code: "forbidden" },
    });
    expect(decisionWrites()).toHaveLength(1);
    expect(worker).not.toHaveBeenCalled();
  });

  it("keeps the verified decision and marks only posting unconfirmed on a bad T57 acknowledgement", async () => {
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    allowWorkerMembership();
    worker.mockResolvedValue(
      Buffer.from(
        JSON.stringify({
          command: operation,
          receipt: { ...postingReceipt, decision_id: id(199) },
        }),
      ),
    );
    replies.push(...pending(), ...committed());
    await expect(recordEquityDecision(input)).resolves.toEqual({
      status: "recorded",
      receipt,
      posting: { status: "unconfirmed" },
    });
    expect(decisionWrites()).toHaveLength(1);
    expect(worker).toHaveBeenCalledTimes(1);
  });
});

describe("historical Equity posting status", () => {
  const workspaceRpc = "/rest/v1/rpc/read_equity_workspace_grant";
  const postingRpc = "/rest/v1/rpc/read_equity_posting_status";
  const postingAttempt = {
    ...identity,
    intent: "post_native",
    request_id: id(20),
    decision_id: id(21),
    review_sha256: "a".repeat(64),
    batch_sha256: "b".repeat(64),
  };
  const postingReceipt = {
    ...postingAttempt,
    posting_id: id(22),
    ledger_revision: "9007199254740994",
    posted_at: "2026-12-14T09:00:04.999999+00:00",
  };
  const notConfirmed = { status: "unconfirmed" };

  it("binds the scalar T56 receipt to the exact historical attempt and current authority", async () => {
    replies.push(json(membership), json(postingReceipt), json(membership));
    const result = await recoverEquityPosting(postingAttempt);
    expect(result).toEqual({ status: "historical", receipt: postingReceipt });
    expect(verify).toHaveBeenCalledTimes(2);
    expect(requests.map(({ url }) => url)).toEqual([
      workspaceRpc,
      postingRpc,
      workspaceRpc,
    ]);
    for (const request of requests) {
      expect(request.method).toBe("POST");
      expect(request.headers).toMatchObject({
        authorization: bearer,
        apikey: "synthetic-public-key",
        "cache-control": "no-store, no-cache",
        "accept-encoding": "identity",
      });
    }
    const { p_expected_revision, ...scope } = rpcScope;
    expect(JSON.parse(requests[1]!.body)).toEqual({
      ...scope,
      p_expected_revision,
      p_request_id: postingAttempt.request_id,
      p_decision_id: postingAttempt.decision_id,
      p_intent: postingAttempt.intent,
      p_review_sha256: postingAttempt.review_sha256,
      p_batch_sha256: postingAttempt.batch_sha256,
    });
    for (const request of [requests[0]!, requests[2]!]) {
      expect(JSON.parse(request.body)).toEqual({
        ...scope,
        p_actor_id: actorId,
      });
    }
  });

  it.each([
    ["absent", null],
    ["partial", { ...postingReceipt, posting_id: undefined }],
    ["foreign actor", { ...postingReceipt, actor_id: id(101) }],
    ["foreign company", { ...postingReceipt, company_id: id(102) }],
    ["replacement grant", { ...postingReceipt, membership_id: id(103) }],
    [
      "changed grant version",
      {
        ...postingReceipt,
        membership_updated_at: "2026-12-14T09:00:01.000008+00:00",
      },
    ],
    ["changed request", { ...postingReceipt, request_id: id(104) }],
    ["changed approval", { ...postingReceipt, decision_id: id(105) }],
    ["changed intent", { ...postingReceipt, intent: "import_ocf" }],
    ["changed review", { ...postingReceipt, review_sha256: "c".repeat(64) }],
    ["changed batch", { ...postingReceipt, batch_sha256: "d".repeat(64) }],
    ["nonconsecutive revision", { ...postingReceipt, ledger_revision: "7" }],
    ["numeric revision", { ...postingReceipt, ledger_revision: 1 }],
    ["extra fields", { ...postingReceipt, objects: [] }],
    ["wrapped row", [postingReceipt]],
  ])("keeps %s responses unconfirmed", async (_label, response) => {
    replies.push(json(membership), json(response));
    expect(await recoverEquityPosting(postingAttempt)).toEqual(notConfirmed);
    expect(requests.map(({ url }) => url)).toEqual([workspaceRpc, postingRpc]);
  });

  it.each([
    json(postgrestError("42501"), 403),
    json(null, 307, { Location: "/unexpected" }),
    json(postingReceipt, 206),
    json(postingReceipt, 200, { "Content-Range": "0-1/*" }),
    json(postingReceipt, 200, { "Content-Encoding": "gzip" }),
    json(postingReceipt, 200, { "Content-Type": "text/plain" }),
    json("x".repeat(5_000)),
    (response: ServerResponse) =>
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(
          JSON.stringify(postingReceipt).replace("{", '{"posting_id":null,'),
        ),
    (response: ServerResponse) => {
      response.writeHead(200, {
        "Content-Type": "application/json",
        Trailer: "X-Extra",
      });
      response.write(JSON.stringify(postingReceipt));
      response.addTrailers({ "X-Extra": "synthetic" });
      response.end();
    },
  ])("rejects a transport failure without retrying", async (reply) => {
    replies.push(json(membership), reply);
    expect(await recoverEquityPosting(postingAttempt)).toEqual(notConfirmed);
    expect(requests.map(({ url }) => url)).toEqual([workspaceRpc, postingRpc]);
  });

  it("does not look up an invalid selection or a different workspace", async () => {
    expect(
      await recoverEquityPosting({ ...postingAttempt, decision_id: undefined }),
    ).toEqual(notConfirmed);
    expect(verify).not.toHaveBeenCalled();

    const changedSession = { ...session, companyId: id(200) };
    verify.mockResolvedValue({
      ...changedSession,
      expiry: Date.now() + 60_000,
    });
    expect(await recoverEquityPosting(postingAttempt)).toEqual(notConfirmed);
    expect(requests).toEqual([]);
  });

  it("requires current administrator access before dispatch", async () => {
    replies.push(json({ ...membership, role: "member" }));
    expect(await recoverEquityPosting(postingAttempt)).toEqual(notConfirmed);
    expect(requests.map(({ url }) => url)).toEqual([workspaceRpc]);
  });

  it("withholds the receipt when the bearer changes", async () => {
    const expiry = Date.now() + 60_000;
    verify
      .mockResolvedValueOnce({ ...session, expiry })
      .mockResolvedValueOnce({ ...session, expiry, bearer: "Bearer rotated" });
    replies.push(json(membership), json(postingReceipt));
    expect(await recoverEquityPosting(postingAttempt)).toEqual(notConfirmed);
    expect(requests.map(({ url }) => url)).toEqual([workspaceRpc, postingRpc]);
  });

  it.each([
    json(postgrestError("42501"), 403),
    json({ ...membership, id: id(201) }),
    json({ ...membership, role: "member" }),
  ])("withholds receipt when authority changes", async (grantReply) => {
    replies.push(json(membership), json(postingReceipt), grantReply);
    expect(await recoverEquityPosting(postingAttempt)).toEqual(notConfirmed);
    expect(requests.map(({ url }) => url)).toEqual([
      workspaceRpc,
      postingRpc,
      workspaceRpc,
    ]);
  });

  it("does not disclose a receipt when cancellation interrupts the final authority check", async () => {
    const cancellation = new AbortController();
    replies.push(json(membership), json(postingReceipt), (response) => {
      cancellation.abort();
      json(membership)(response);
    });
    expect(
      await recoverEquityPosting(postingAttempt, cancellation.signal),
    ).toEqual(notConfirmed);
    expect(requests.map(({ url }) => url)).toEqual([
      workspaceRpc,
      postingRpc,
      workspaceRpc,
    ]);
  });
});

describe("historical Equity proposal recovery", () => {
  const workspaceRpc = "/rest/v1/rpc/read_equity_workspace_grant";
  const recoveryRpc = "/rest/v1/rpc/read_equity_proposal_status";
  const selected = { ...grant, company_id: companyId, actor_id: actorId };
  const lookup = { ...selected, submission_id: id(20) };
  const recovered = {
    company_id: companyId,
    submission_id: lookup.submission_id,
    intent: "post_native",
    request_id: id(21),
    expected_revision: selection.expected_revision,
    state: "posted",
  };
  const proposer = {
    ...membership,
    role: "member",
    workspace_scopes: ["equity"],
  };
  const unconfirmed = { status: "unconfirmed" };

  it.each(["recorded", "stale", "rejected", "approved", "posted"])(
    "confirms the exact %s receipt using the original bearer and a final grant read",
    async (state) => {
      const receipt = { ...recovered, state };
      replies.push(json(proposer), json(receipt), json(proposer));
      expect(await recoverEquityProposal(lookup)).toEqual({
        status: "confirmed",
        receipt,
      });
      expect(requests.map(({ url }) => url)).toEqual([
        workspaceRpc,
        recoveryRpc,
        workspaceRpc,
      ]);
      expect(verify).toHaveBeenCalledTimes(2);
      for (const request of requests) {
        expect(request.method).toBe("POST");
        expect(request.headers).toMatchObject({
          authorization: bearer,
          apikey: "synthetic-public-key",
          "cache-control": "no-store, no-cache",
          "accept-encoding": "identity",
        });
      }
      const scope = {
        p_company_id: companyId,
        p_membership_id: grant.membership_id,
        p_membership_updated_at: grant.membership_updated_at,
      };
      expect(JSON.parse(requests[1]!.body)).toEqual({
        ...scope,
        p_submission_id: lookup.submission_id,
      });
      for (const request of [requests[0]!, requests[2]!]) {
        expect(JSON.parse(request.body)).toEqual({
          ...scope,
          p_actor_id: actorId,
        });
      }
    },
  );

  it.each([
    ["absent", null],
    ["array-wrapped", [recovered]],
    ["foreign company", { ...recovered, company_id: id(101) }],
    ["different submission", { ...recovered, submission_id: id(102) }],
    ["different request", { ...recovered, request_id: id(103) }],
    ["different intent", { ...recovered, intent: "import_ocf" }],
    ["changed revision", { ...recovered, expected_revision: "1" }],
    ["numeric revision", { ...recovered, expected_revision: 1 }],
    ["invalid state", { ...recovered, state: "pending" }],
    ["additional data", { ...recovered, objects: [] }],
  ])("keeps a %s receipt unconfirmed", async (_label, receipt) => {
    const known = {
      request_id: recovered.request_id,
      intent: recovered.intent,
      expected_revision: recovered.expected_revision,
    };
    replies.push(json(proposer), json(receipt));
    expect(await recoverEquityProposal({ ...lookup, ...known })).toEqual(
      unconfirmed,
    );
    expect(requests.map(({ url }) => url)).toEqual([workspaceRpc, recoveryRpc]);
  });

  it.each([
    json(postgrestError("42501"), 403),
    json(null, 404),
    json(null, 307, { Location: "/unexpected" }),
    json(recovered, 200, { "Content-Range": "0-1/*" }),
    json("x".repeat(5_000)),
    (response: ServerResponse) =>
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(recovered).replace("{", '{"request_id":null,')),
  ])(
    "rejects a failed or malformed exchange without retrying",
    async (reply) => {
      replies.push(json(proposer), reply);
      expect(await recoverEquityProposal(lookup)).toEqual(unconfirmed);
      expect(requests.map(({ url }) => url)).toEqual([
        workspaceRpc,
        recoveryRpc,
      ]);
    },
  );

  it("rejects an invalid submission ID and a session for another workspace", async () => {
    expect(
      await recoverEquityProposal({ ...lookup, submission_id: "wrong" }),
    ).toEqual(unconfirmed);
    expect(verify).not.toHaveBeenCalled();

    verify.mockResolvedValue({
      ...session,
      companyId: id(104),
      expiry: Date.now() + 60_000,
    });
    expect(await recoverEquityProposal(lookup)).toEqual(unconfirmed);
    expect(requests).toEqual([]);
  });

  it("does not dispatch the lookup without proposal rights", async () => {
    replies.push(json({ ...proposer, workspace_scopes: ["record"] }));
    expect(await recoverEquityProposal(lookup)).toEqual(unconfirmed);
    expect(requests.map(({ url }) => url)).toEqual([workspaceRpc]);
  });

  it.each([
    { bearer: "Bearer rotated" },
    { companyId: id(105) },
    {
      verified: {
        ...session.verified,
        user: { ...session.verified.user, id: id(106) },
      },
    },
  ])(
    "withholds a receipt when the authenticated session changes",
    async (change) => {
      const expiry = Date.now() + 60_000;
      verify
        .mockResolvedValueOnce({ ...session, expiry })
        .mockResolvedValueOnce({ ...session, expiry, ...change });
      replies.push(json(proposer), json(recovered));
      expect(await recoverEquityProposal(lookup)).toEqual(unconfirmed);
      expect(requests.map(({ url }) => url)).toEqual([
        workspaceRpc,
        recoveryRpc,
      ]);
    },
  );

  it.each([
    json(postgrestError("42501"), 403),
    json({ ...proposer, id: id(107) }),
    json({ ...proposer, updated_at: "2026-12-14T09:00:01.000008+00:00" }),
    json({ ...proposer, workspace_scopes: [] }),
  ])("withholds a receipt when the final workspace grant fails", async (last) => {
    replies.push(json(proposer), json(recovered), last);
    expect(await recoverEquityProposal(lookup)).toEqual(unconfirmed);
    expect(requests.map(({ url }) => url)).toEqual([
      workspaceRpc,
      recoveryRpc,
      workspaceRpc,
    ]);
  });

  it("withholds a receipt if cancellation interrupts the final grant read", async () => {
    const cancellation = new AbortController();
    replies.push(json(proposer), json(recovered), (response) => {
      cancellation.abort();
      json(proposer)(response);
    });
    expect(await recoverEquityProposal(lookup, cancellation.signal)).toEqual(
      unconfirmed,
    );
    expect(requests.map(({ url }) => url)).toEqual([
      workspaceRpc,
      recoveryRpc,
      workspaceRpc,
    ]);
  });

  it("caps the whole read at ten seconds and prevents late dispatch", async () => {
    vi.useFakeTimers();
    let unblock: ((value: Authorized) => void) | undefined;
    verify.mockImplementationOnce(
      () =>
        new Promise<Authorized>((resolve) => {
          unblock = resolve;
        }),
    );
    const result = recoverEquityProposal(lookup);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toEqual(unconfirmed);
    unblock?.({ ...session, expiry: Date.now() + 60_000 });
    expect(verify.mock.calls[0]?.[0].aborted).toBe(true);
    expect(requests).toEqual([]);
  });
});
