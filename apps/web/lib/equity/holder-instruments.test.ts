import { once } from "node:events";
import { createServer, type Server, type ServerResponse } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEquityWorkerSession, getVaultSession } from "../auth/session";
import { listHolderInstrumentChoices } from "./holder-instruments";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({
  getEquityWorkerSession: vi.fn(),
  getVaultSession: vi.fn(),
}));

const uuid = (last: number) =>
  "10000000-0000-4000-8000-" + String(last).padStart(12, "0");
const selection = {
  company_id: uuid(1),
  actor_id: uuid(2),
  membership_id: uuid(3),
  membership_updated_at: "2026-12-01T12:30:00.123456+00:00",
};
const binding = {
  company_id: selection.company_id,
  recipient_id: selection.actor_id,
  membership_id: selection.membership_id,
  membership_updated_at: selection.membership_updated_at,
  mapping_id: uuid(4),
  stakeholder_id: uuid(5),
};
const self = {
  company_id: binding.company_id,
  recipient_id: binding.recipient_id,
  recipient_membership_id: binding.membership_id,
  recipient_membership_updated_at: binding.membership_updated_at,
  mapping_id: binding.mapping_id,
  stakeholder_id: binding.stakeholder_id,
  recipient_verified: true,
};
const first = {
  issuance_row_id: uuid(6),
  security_id: "synthetic-security",
  document_id: uuid(7),
  document_version_id: uuid(8),
};
const second = {
  ...first,
  issuance_row_id: uuid(9),
  security_id: "another-fictional-issuance",
};
const bearer = "Bearer synthetic-holder-session";
const instrument = Buffer.from("fictional instrument bytes");
const listPath = "/holder/instruments";
const confirmPath = "/holder/instruments/confirm";
const sessions = vi.mocked(getEquityWorkerSession);
const vaultSessions = vi.mocked(getVaultSession);
const lookup = vi.fn<typeof fetch>();

type Authorized = Extract<
  Awaited<ReturnType<typeof getEquityWorkerSession>>,
  { status: "authorized" }
>;
type Request = { path: string; body: unknown; lookups: number };
type Reply = (response: ServerResponse) => void;

let session: Authorized;
let listener: Server;
let replies: Reply[];
let requests: Request[];

function json(value: unknown): Reply {
  return (response) => {
    const body = JSON.stringify(value);
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
    });
    response.end(body);
  };
}

function receipt(...references: (typeof first)[]) {
  return json({ ...binding, references });
}

function receiptWith(fields: Partial<typeof binding>) {
  return json({ ...binding, ...fields, references: [first] });
}

function status(code: number): Reply {
  return (response) => {
    response.writeHead(code, {
      "Cache-Control": "no-store",
      Location: "https://synthetic.example/unused",
    });
    response.end();
  };
}

function vaultBytes(response: ServerResponse) {
  response.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": "application/octet-stream",
    "Content-Length": instrument.length,
  });
  response.end(instrument);
}

async function discover() {
  replies.push(receipt(first, second));
  return listHolderInstrumentChoices(selection);
}

function expectFailure(result: Promise<unknown>, code: string) {
  return expect(result).rejects.toMatchObject({
    name: "HolderInstrumentError",
    code,
  });
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-public-key");
  vi.stubGlobal("fetch", lookup);
  session = {
    status: "authorized",
    companyId: selection.company_id,
    bearer,
    expiry: Date.now() + 60_000,
    verified: {
      user: {
        id: selection.actor_id,
        is_anonymous: false,
      } as Authorized["verified"]["user"],
      client: {} as Authorized["verified"]["client"],
    },
  };
  sessions.mockResolvedValue(session);
  vaultSessions.mockResolvedValue({
    status: "authorized",
    companyId: selection.company_id,
    userId: selection.actor_id,
    expiry: session.expiry,
    bearer,
  });
  lookup.mockImplementation(async () => Response.json(self));
  requests = [];
  replies = [];
  listener = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (
        request.method !== "POST" ||
        request.headers.authorization !== bearer ||
        request.headers.cookie
      ) {
        status(403)(response);
        return;
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      requests.push({
        path: request.url ?? "",
        body,
        lookups: lookup.mock.calls.length,
      });
      (replies.shift() ?? status(503))(response);
    });
  }).listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Test listener");
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:" + address.port);
});

afterEach(async () => {
  listener.closeAllConnections();
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("holder instrument discovery and delivery", () => {
  it("binds two issuances to the same exact version", async () => {
    lookup.mockImplementation(async () =>
      Response.json({ mapping: self, revision: "4" }),
    );
    const found = await discover();
    expect(found.choices).toHaveLength(2);
    expect(new Set(found.choices).size).toBe(2);
    expect(JSON.stringify(found)).not.toContain(uuid(7));
    expect(JSON.stringify(found)).not.toContain(first.security_id);
    expect(JSON.stringify(found)).not.toContain(bearer);
    expect(requests).toEqual([{ path: listPath, body: selection, lookups: 1 }]);

    for (const [index, reference] of [first, second].entries()) {
      replies.push(receipt(reference), vaultBytes, receipt(reference));
      const bytes = await found.download(selection, found.choices[index]);
      expect(Buffer.from(bytes)).toEqual(instrument);
      const count = 3 + index * 2;
      expect(requests.slice(-3)).toEqual([
        {
          path: confirmPath,
          body: { ...selection, reference },
          lookups: count,
        },
        {
          path: "/vault",
          body: {
            operation: "download",
            companyId: selection.company_id,
            userId: selection.actor_id,
            payload: {
              documentId: first.document_id,
              versionId: first.document_version_id,
            },
          },
          lookups: count,
        },
        {
          path: confirmPath,
          body: { ...selection, reference },
          lookups: count + 1,
        },
      ]);
    }
    for (const [, init] of lookup.mock.calls) {
      expect(new Headers(init?.headers).get("Authorization") === bearer).toBe(
        true,
      );
      expect(init).toMatchObject({ redirect: "error", cache: "no-store" });
    }
  });

  it("rechecks the self-mapping after empty discovery", async () => {
    replies.push(receipt());
    const found = await listHolderInstrumentChoices(selection);
    expect(found.choices).toEqual([]);
    expect(lookup).toHaveBeenCalledTimes(2);
    await expectFailure(found.download(selection, uuid(22)), "forbidden");
    expect(requests).toHaveLength(1);
  });

  it("rejects a choice from a different discovery", async () => {
    const original = await discover();
    const another = await discover();
    await expectFailure(
      original.download(selection, another.choices[0]),
      "forbidden",
    );
    expect(requests.map(({ path }) => path)).toEqual([listPath, listPath]);
  });

  it.each([403, 404, 503, 302])(
    "withholds bytes on independent vault HTTP %i",
    async (code) => {
      const found = await discover();
      replies.push(receipt(first), status(code));
      await expectFailure(
        found.download(selection, found.choices[0]),
        code === 403 ? "forbidden" : "unavailable",
      );
      expect(requests.map(({ path }) => path)).toEqual([
        listPath,
        confirmPath,
        "/vault",
      ]);
    },
  );

  it("rejects a changed bearer before vault dispatch", async () => {
    const found = await discover();
    vaultSessions.mockImplementationOnce(async () => ({
      status: "authorized",
      companyId: selection.company_id,
      userId: selection.actor_id,
      expiry: session.expiry,
      bearer: "Bearer synthetic-replacement",
    }));
    replies.push(receipt(first));
    await expectFailure(
      found.download(selection, found.choices[0]),
      "unauthenticated",
    );
    expect(requests.map(({ path }) => path)).toEqual([listPath, confirmPath]);
  });

  it.each(["before", "after"])(
    "withholds bytes when %s retrieval confirmation cannot establish its audit",
    async (phase) => {
      const found = await discover();
      if (phase === "after") replies.push(receipt(first), vaultBytes);
      replies.push(status(503));
      await expectFailure(
        found.download(selection, found.choices[0]),
        "unavailable",
      );
      expect(requests.at(-1)?.path).toBe(confirmPath);
      expect(requests.some(({ path }) => path === "/vault")).toBe(
        phase === "after",
      );
    },
  );

  it.each([
    { ...first, issuance_row_id: second.issuance_row_id },
    { ...first, security_id: second.security_id },
    { ...first, document_id: uuid(20) },
    { ...first, document_version_id: uuid(20) },
  ])("rejects a changed confirmation field", async (swapped) => {
    const found = await discover();
    replies.push(receipt(swapped));
    await expectFailure(
      found.download(selection, found.choices[0]),
      "unavailable",
    );
    expect(requests.at(-1)?.path).toBe(confirmPath);
    expect(vaultSessions).not.toHaveBeenCalled();
  });

  it.each([
    [
      "extra fields",
      json({ ...binding, references: [], private_field: "fixture" }),
    ],
    [
      "duplicate issuance",
      receipt(first, { ...second, issuance_row_id: first.issuance_row_id }),
    ],
    [
      "duplicate security",
      receipt(first, { ...second, security_id: first.security_id }),
    ],
    [
      "inconsistent version",
      receipt(first, { ...second, document_id: uuid(10) }),
    ],
    [
      "oversized security ID",
      receipt({ ...first, security_id: "x".repeat(16_385) }),
    ],
    ["wrong workspace", receiptWith({ company_id: uuid(10) })],
    ["wrong recipient", receiptWith({ recipient_id: uuid(10) })],
    ["wrong grant", receiptWith({ membership_id: uuid(10) })],
    [
      "wrong timestamp",
      receiptWith({
        membership_updated_at: "2026-12-01T12:30:00.123455+00:00",
      }),
    ],
    ["wrong stakeholder", receiptWith({ stakeholder_id: uuid(10) })],
  ] as const)("rejects discovery with %s", async (_case, reply) => {
    replies.push(reply);
    await expectFailure(listHolderInstrumentChoices(selection), "unavailable");
    expect(requests.map(({ path }) => path)).toEqual([listPath]);
  });

  it.each(['{"references":[],"references":[]}', '{"references":'])(
    "rejects an invalid discovery receipt",
    async (body) => {
      replies.push((response) => {
        response.writeHead(200, {
          "Cache-Control": "no-store",
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        });
        response.end(body);
      });
      await expectFailure(
        listHolderInstrumentChoices(selection),
        "unavailable",
      );
    },
  );

  it.each([
    ["list", 10_616_832],
    ["confirm", 394_240],
  ] as const)("rejects an oversized %s frame", async (phase, limit) => {
    const oversized: Reply = (response) => {
      response.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Type": "application/json",
        "Content-Length": limit + 1,
      });
      response.end("{}");
    };
    if (phase === "list") {
      replies.push(oversized);
      await expectFailure(
        listHolderInstrumentChoices(selection),
        "unavailable",
      );
    } else {
      const found = await discover();
      replies.push(oversized);
      await expectFailure(
        found.download(selection, found.choices[0]),
        "unavailable",
      );
    }
    expect(vaultSessions).not.toHaveBeenCalled();
  });

  it.each([
    ["grant replacement", { ...self, recipient_membership_id: uuid(10) }],
    [
      "grant version change",
      {
        ...self,
        recipient_membership_updated_at: "2026-12-01T12:30:00.123455+00:00",
      },
    ],
    ["mapping replacement", { ...self, mapping_id: uuid(10) }],
    ["stakeholder replacement", { ...self, stakeholder_id: uuid(10) }],
  ] as const)("denies a %s before retrieval", async (_case, replacement) => {
    const found = await discover();
    lookup.mockResolvedValueOnce(Response.json(replacement));
    await expectFailure(
      found.download(selection, found.choices[0]),
      "forbidden",
    );
    expect(requests.map(({ path }) => path)).toEqual([listPath]);
  });

  it.each([
    ["workspace", { companyId: uuid(10) }, "forbidden"],
    ["session", { bearer: "Bearer synthetic-replacement" }, "unauthenticated"],
  ] as const)("denies a changed %s", async (_case, replacement, code) => {
    const found = await discover();
    sessions.mockResolvedValueOnce({ ...session, ...replacement });
    await expectFailure(found.download(selection, found.choices[0]), code);
    expect(requests.map(({ path }) => path)).toEqual([listPath]);
  });

  it.each([
    ["workspace", { companyId: uuid(10) }, "forbidden"],
    ["session", { bearer: "Bearer synthetic-replacement" }, "unauthenticated"],
  ] as const)(
    "withholds bytes if the %s changes during confirmation",
    async (_case, replacement, code) => {
      const found = await discover();
      replies.push(receipt(first), vaultBytes, (response) => {
        sessions.mockResolvedValueOnce({ ...session, ...replacement });
        receipt(first)(response);
      });
      await expectFailure(found.download(selection, found.choices[0]), code);
      expect(requests.map(({ path }) => path)).toEqual([
        listPath,
        confirmPath,
        "/vault",
        confirmPath,
      ]);
    },
  );

  it("withholds choices after an in-flight workspace change", async () => {
    replies.push((response) => {
      sessions.mockResolvedValueOnce({ ...session, companyId: uuid(10) });
      receipt(first)(response);
    });
    await expectFailure(listHolderInstrumentChoices(selection), "forbidden");
    expect(requests.map(({ path }) => path)).toEqual([listPath]);
  });

  it.each([
    ["workspace", { companyId: uuid(10) }, "forbidden"],
    ["session", { bearer: "Bearer synthetic-replacement" }, "unauthenticated"],
  ] as const)(
    "withholds choices if the %s changes during the final self-mapping lookup",
    async (_case, replacement, code) => {
      lookup
        .mockResolvedValueOnce(Response.json(self))
        .mockImplementationOnce(async () => {
          sessions.mockResolvedValue({ ...session, ...replacement });
          return Response.json(self);
        });
      await expectFailure(discover(), code);
      expect(lookup).toHaveBeenCalledTimes(2);
      expect(requests.map(({ path }) => path)).toEqual([listPath]);
    },
  );

  it("withholds bytes after in-flight mapping revocation", async () => {
    const found = await discover();
    replies.push(receipt(first), (response) => {
      lookup.mockResolvedValueOnce(Response.json(null));
      vaultBytes(response);
    });
    await expectFailure(
      found.download(selection, found.choices[0]),
      "forbidden",
    );
    expect(requests.map(({ path }) => path)).toEqual([
      listPath,
      confirmPath,
      "/vault",
    ]);
  });

  it.each(["cancelled", "timeout"] as const)(
    "withholds bytes if the final confirmation is %s",
    async (code) => {
      const found = await discover();
      const controller = new AbortController();
      const reached = new Promise<void>((resolve) => {
        replies.push(receipt(first), vaultBytes, () => resolve());
      });
      if (code === "timeout")
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const pending = found.download(
        selection,
        found.choices[0],
        controller.signal,
      );
      const assertion = expectFailure(pending, code);
      await reached;
      if (code === "timeout") await vi.advanceTimersByTimeAsync(30_000);
      else controller.abort(new Error("fixture cancellation details"));
      await assertion;
      expect(requests.at(-1)?.path).toBe(confirmPath);
    },
  );
});
