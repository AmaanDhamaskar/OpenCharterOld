import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getEquityLedgerSession } from "../../../../lib/auth/session";
import { downloadSelectionDigest } from "../../../../lib/equity/download";
import { GET, POST } from "./route";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../../../../lib/auth/config", () => ({
  appOrigin: () => new URL("https://fictional.example"),
  supabaseConfig: () => ({ url: "https://synthetic.example", key: "fake-key" }),
}));
vi.mock("../../../../lib/auth/session", () => ({
  getEquityLedgerSession: vi.fn(),
}));
vi.mock("../../../../lib/auth/supabase", () => ({
  createSessionClient: async () => ({ auth: { getUser } }),
}));

function id(n: number) {
  return `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}
const grant = {
  id: id(3),
  company_id: id(1),
  user_id: id(2),
  updated_at: "2026-01-12T01:23:45.123456+00:00",
  role: "finance" as const,
  workspace_scopes: ["equity"] as const,
};
const selection = {
  companyId: grant.company_id,
  userId: grant.user_id,
  membershipId: grant.id,
  membershipUpdatedAt: grant.updated_at,
  role: grant.role,
  workspaceScopes: grant.workspace_scopes,
  revision: "1",
};
const issuer = {
  object_type: "ISSUER",
  id: "fictional-issuer",
  legal_name: "Fictional Export Company",
  formation_date: "2020-01-01",
  country_of_formation: "US",
};
const head = {
  company_id: grant.company_id,
  id: id(4),
  ledger_revision: "1",
  position: 1,
};
function postedObject(
  payload: { id: string; object_type: string },
  revision: string,
  position: number,
  rowId: number,
) {
  return {
    company_id: grant.company_id,
    id: id(rowId),
    ledger_revision: revision,
    position,
    source: "native",
    object_type: payload.object_type,
    ocf_id: payload.id,
    payload,
  };
}
const posted = postedObject(issuer, "1", 1, 4);
const fetchMock = vi.fn<typeof fetch>();
const verifySession = vi.mocked(getEquityLedgerSession);

function request(
  overrides: Record<string, string | undefined> = {},
  search = "",
) {
  return new Request(`https://fictional.example/api/equity/download${search}`, {
    method: "POST",
    headers: {
      Origin: "https://fictional.example",
      Host: "fictional.example",
      "Sec-Fetch-Site": "same-origin",
      "X-Equity-Format": "ocf",
      "X-Equity-Revision": "1",
      "X-Equity-Selection": downloadSelectionDigest(selection),
      ...Object.fromEntries(
        Object.entries(overrides).filter(([, value]) => value !== undefined),
      ),
    },
  });
}

function rows(data: unknown[], total = data.length, offset = 0) {
  return Response.json(data, {
    status: data.length < total ? 206 : 200,
    headers: {
      "Content-Range":
        total === 0 ? "*/0" : `${offset}-${offset + data.length - 1}/${total}`,
      "Preference-Applied": "count=exact, timezone=UTC",
    },
  });
}

function queueAuthority(
  memberships: unknown[] = [grant],
  currentHead = head,
  total = 1,
) {
  fetchMock
    .mockResolvedValueOnce(rows([currentHead], total))
    .mockResolvedValueOnce(rows(memberships))
    .mockResolvedValueOnce(rows([currentHead], total))
    .mockResolvedValueOnce(rows(memberships));
}

function queueSnapshot(objects = [posted]) {
  const { company_id, id, ledger_revision, position } = objects.at(-1)!;
  const currentHead = { company_id, id, ledger_revision, position };
  fetchMock
    .mockResolvedValueOnce(rows([grant]))
    .mockResolvedValueOnce(rows([currentHead], objects.length));
  for (let offset = 0; offset < objects.length; offset += 250) {
    fetchMock.mockResolvedValueOnce(
      rows(objects.slice(offset, offset + 250), objects.length, offset),
    );
  }
  queueAuthority([grant], currentHead, objects.length);
  return currentHead;
}

function receipt(format: "ocf" | "csv", revision = selection.revision) {
  return Response.json({
    company_id: selection.companyId,
    actor_id: selection.userId,
    membership_id: selection.membershipId,
    membership_updated_at: selection.membershipUpdatedAt,
    ledger_revision: revision,
    format,
    audit_id: id(5),
    authorized_at: "2026-01-12T12:34:56.987654+00:00",
    import_manifest: null,
  });
}

function audits() {
  const calls = fetchMock.mock.calls;
  return calls.filter(([, options]) => options?.method === "POST").length;
}

beforeEach(() => {
  vi.resetAllMocks();
  verifySession.mockResolvedValue({
    status: "authorized",
    companyId: selection.companyId,
    userId: selection.userId,
    bearer: "Bearer fictional-token",
    expiry: Date.now() + 60_000,
  });
  getUser.mockResolvedValue({
    data: { user: { id: selection.userId, is_anonymous: false } },
    error: null,
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function expectDenial(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.has("Content-Disposition")).toBe(false);
  expect(response.headers.has("X-Equity-Revision")).toBe(false);
  expect(response.headers.has("Access-Control-Allow-Origin")).toBe(false);
  expect(await response.json()).toEqual({ code });
}

it.each([
  { format: "ocf" as const, name: "equity-ocf.zip", media: "application/zip" },
  {
    format: "csv" as const,
    name: "equity.csv",
    media: "text/csv; charset=utf-8",
  },
])("releases the confirmed $format", async ({ format, name, media }) => {
  queueSnapshot();
  queueSnapshot();
  fetchMock.mockResolvedValueOnce(receipt(format));
  queueAuthority();
  const response = await POST(request({ "X-Equity-Format": format }));
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Disposition")).toBe(
    `attachment; filename="${name}"`,
  );
  expect(response.headers.get("Content-Type")).toBe(media);
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("X-Equity-Revision")).toBe("1");
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(response.headers.get("Content-Length")).toBe(String(bytes.length));
  if (format === "ocf") {
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(bytes.includes("ocf-manifest.json")).toBe(true);
    expect(bytes.includes('"generated_at":"2026-01-12T12:34:56Z"')).toBe(true);
  } else {
    expect(
      bytes.toString().endsWith('"1","2026-01-12","","","","",""\r\n'),
    ).toBe(true);
  }
  expect(audits()).toBe(1);
  expect(getUser).toHaveBeenCalledTimes(3);
});

function stockClass(classId: string, name: string) {
  return {
    object_type: "STOCK_CLASS",
    id: classId,
    name,
    class_type: "COMMON",
    default_id_prefix: "C-",
    board_approval_date: "2020-01-01",
    initial_shares_authorized: "10000",
    votes_per_share: "1",
    seniority: "1",
  };
}

function stakeholder(holderId: string, legalName: string) {
  return {
    object_type: "STAKEHOLDER",
    id: holderId,
    name: { legal_name: legalName },
    stakeholder_type: "INSTITUTION",
  };
}

function stockIssuance(serial: string, classId: string, holderId: string) {
  return {
    object_type: "TX_STOCK_ISSUANCE",
    id: "issuance-" + serial,
    security_id: "security-" + serial,
    custom_id: "C-" + serial,
    date: "2020-01-02",
    stock_class_id: classId,
    stakeholder_id: holderId,
    share_price: { amount: "1.2300", currency: "USD" },
    quantity: "10.000",
    stock_legend_ids: [],
    security_law_exemptions: [],
  };
}

async function requestCsv(objects: (typeof posted)[]) {
  const currentHead = queueSnapshot(objects);
  const { ledger_revision: revision } = queueSnapshot(objects);
  fetchMock.mockResolvedValueOnce(receipt("csv", revision));
  queueAuthority([grant], currentHead, objects.length);
  const response = await POST(
    request({
      "X-Equity-Format": "csv",
      "X-Equity-Revision": revision,
      "X-Equity-Selection": downloadSelectionDigest({ ...selection, revision }),
    }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("X-Equity-Revision")).toBe(revision);
  expect(audits()).toBe(1);
  return (await response.text()).split("\r\n");
}

it.each(["stock class", "stakeholder"])(
  "keeps 400 holdings when a long %s name is repeated",
  async (repeated) => {
    const classRepeated = repeated === "stock class";
    const label = ' ="' + "🐙".repeat(6_000);
    const displayedLabel = "'" + ' =""' + "🐙".repeat(60) + "…";
    const payloads: { id: string; object_type: string }[] = [
      issuer,
      classRepeated ? stockClass("class", label) : stakeholder("holder", label),
    ];
    const holdings = Array.from({ length: 400 }, (_, index) => {
      const serial = String(index).padStart(3, "0");
      const classId = classRepeated ? "class" : "class-" + serial;
      const holderId = classRepeated ? "holder-" + serial : "holder";
      payloads.push(
        classRepeated
          ? stakeholder(holderId, "Fictional Holder")
          : stockClass(classId, "Fictional Class"),
        stockIssuance(serial, classId, holderId),
      );
      const className = classRepeated ? displayedLabel : "Fictional Class";
      const holderName = classRepeated ? "Fictional Holder" : displayedLabel;
      return `"1","2026-01-12","id:${classId}","${className}","id:${holderId}","${holderName}","10"`;
    });
    const objects = payloads.map((payload, index) =>
      postedObject(payload, "1", index + 1, index + 100),
    );

    const [header, ...lines] = await requestCsv(objects);
    expect(header).toContain('"Stock class ID","Stock class"');
    expect(lines).toEqual([...holdings, ""]);
  },
);

it("keeps formula-like and literal apostrophe IDs distinct", async () => {
  const classId = '+fictional,"class"';
  const holderId = "-fictional-holder";
  const apostropheClassId = "'" + classId;
  const apostropheHolderId = "'" + holderId;
  const payloads = [
    issuer,
    stockClass(classId, "Fictional Class"),
    stockClass(apostropheClassId, "Fictional Class"),
    stakeholder(holderId, "Fictional Holder"),
    stakeholder(apostropheHolderId, "Fictional Holder"),
    stockIssuance("first", classId, holderId),
    stockIssuance("second", apostropheClassId, apostropheHolderId),
  ];
  const objects = payloads.map((payload, index) =>
    postedObject(payload, "1", index + 1, index + 100),
  );

  const [, ...lines] = await requestCsv(objects);
  expect(lines).toHaveLength(3);
  expect(lines.at(-1)).toBe("");
  for (const [expectedClass, expectedHolder] of [
    ['+fictional,""class""', "-fictional-holder"],
    [`'+fictional,""class""`, "'-fictional-holder"],
  ]) {
    expect(lines).toContain(
      `"1","2026-01-12","id:${expectedClass}","Fictional Class","id:${expectedHolder}","Fictional Holder","10"`,
    );
  }
});

it("keeps maximum-length IDs with one header across CSV batches", async () => {
  const classId = "+" + "界".repeat(16_383);
  const longHolderId = "'+" + "🐙".repeat(8_191);
  const className = "🐙".repeat(64);
  const holders = Array.from({ length: 180 }, (_, index) =>
    stakeholder(
      index === 0 ? longHolderId : "holder-" + String(index).padStart(3, "0"),
      "Fictional Holder",
    ),
  );
  const objects = [issuer, stockClass(classId, className), ...holders].map(
    (payload, index) => postedObject(payload, "1", index + 1, index + 100),
  );
  for (const [index, holder] of holders.entries()) {
    const serial = String(index).padStart(3, "0");
    objects.push(
      postedObject(
        stockIssuance(serial, classId, holder.id),
        index < 90 ? "2" : "3",
        (index % 90) + 1,
        index + 500,
      ),
    );
  }

  const [header, ...lines] = await requestCsv(objects);
  expect(header).toContain('"Stock class ID","Stock class"');
  expect(lines).toHaveLength(181);
  for (const [index, holder] of holders.entries()) {
    expect(
      lines[index] ===
        `"3","2026-01-12","id:${classId}","${className}","id:${holder.id}","Fictional Holder","10"`,
    ).toBe(true);
  }
  expect(lines.at(-1)).toBe("");
});

it.each([
  { headers: { Origin: "https://unrelated.example" }, status: 403 },
  { headers: { Host: "unrelated.example" }, status: 403 },
  { headers: { "Sec-Fetch-Site": "same-site" }, status: 403 },
  { headers: { "Sec-Purpose": "prefetch" }, status: 400 },
  { headers: { "X-Equity-Format": "OCF" }, status: 400 },
  { headers: { "X-Equity-Revision": "01" }, status: 400 },
  { headers: { "X-Equity-Selection": "fictional" }, status: 400 },
])("denies a request with $headers", async ({ headers, status }) => {
  await expectDenial(
    await POST(request(headers)),
    status,
    status === 400 ? "invalid_request" : "forbidden",
  );
  expect(verifySession).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("rejects GET and query parameters before any ledger access", async () => {
  expect(GET().status).toBe(405);
  await expectDenial(
    await POST(request({}, "?format=ocf")),
    400,
    "invalid_request",
  );
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each(["unauthenticated", "forbidden"] as const)(
  "rejects a %s caller",
  async (status) => {
    verifySession.mockResolvedValueOnce({ status });
    await expectDenial(
      await POST(request()),
      status === "unauthenticated" ? 401 : 403,
      status,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it.each([
  { "X-Equity-Revision": "2" },
  {
    "X-Equity-Selection": downloadSelectionDigest({
      ...selection,
      membershipUpdatedAt: "2026-01-12T01:23:45.123455+00:00",
    }),
  },
  {
    "X-Equity-Selection": downloadSelectionDigest({
      ...selection,
      companyId: id(6),
    }),
  },
])("rejects a stale selection before audit", async (headers) => {
  queueSnapshot();
  await expectDenial(await POST(request(headers)), 409, "changed");
  expect(audits()).toBe(0);
});

it("withholds an incomplete ledger before audit", async () => {
  queueSnapshot();
  fetchMock
    .mockResolvedValueOnce(rows([grant]))
    .mockResolvedValueOnce(rows([head]))
    .mockResolvedValueOnce(rows([]));
  await expectDenial(await POST(request()), 503, "unavailable");
  expect(audits()).toBe(0);
});

it("withholds the download when the audit cannot be verified", async () => {
  queueSnapshot();
  queueSnapshot();
  fetchMock.mockResolvedValueOnce(
    Response.json({ message: "private synthetic data" }, { status: 500 }),
  );
  await expectDenial(await POST(request()), 503, "unavailable");
  expect(audits()).toBe(1);
});

it("withholds the attachment when the final grant check fails", async () => {
  queueSnapshot();
  queueSnapshot();
  fetchMock.mockResolvedValueOnce(receipt("ocf"));
  queueAuthority([]);
  await expectDenial(await POST(request()), 403, "forbidden");
  expect(audits()).toBe(1);
});
