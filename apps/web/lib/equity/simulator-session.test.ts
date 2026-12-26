import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../../../../packages/equity/test/fixtures/lumen-labs-ocf/manifest.json";
import seriesA from "../../../../packages/equity/test/golden/safe-published-series-a.json";
import { getEquityLedgerSession } from "../auth/session";
import { createSeriesAPreset } from "./simulator-preset";
import {
  openSimulatorSession,
  recheckSimulatorSession,
  runSimulatorSession,
  simulatorSessionFingerprint,
} from "./simulator-session";

const { createSessionClient } = vi.hoisted(() => ({
  createSessionClient: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("../auth/config", () => ({
  supabaseConfig: () => ({
    url: "https://synthetic.example",
    key: "fake-public-key",
  }),
}));
vi.mock("../auth/session", () => ({ getEquityLedgerSession: vi.fn() }));
vi.mock("../auth/supabase", () => ({ createSessionClient }));

const companyId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const membershipId = "10000000-0000-4000-8000-000000000003";
const otherId = "10000000-0000-4000-8000-000000000004";
const actor = { companyId, userId };
const grant = {
  company_id: companyId,
  user_id: userId,
  id: membershipId,
  role: "member",
  workspace_scopes: ["equity"],
  updated_at: "2026-12-01T12:00:00.123456+00:00",
};

type RecordIdentity = { id: string; object_type: string };
const records = [
  manifest.issuer,
  ...[
    "financings",
    "stakeholders",
    "stock-classes",
    "stock-legend-templates",
    "stock-plans",
    "transactions",
    "valuations",
    "vesting-terms",
  ].flatMap((name) => {
    const source = new URL(
      "../../../../packages/equity/test/fixtures/lumen-labs-ocf/" +
        name +
        ".json",
      import.meta.url,
    );
    const packet = JSON.parse(readFileSync(source, "utf8")) as {
      items: RecordIdentity[];
    };
    return packet.items;
  }),
];

function row(payload: RecordIdentity, index: number) {
  return {
    company_id: companyId,
    id: `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    ledger_revision: "1",
    position: index + 1,
    source: "native",
    object_type: payload.object_type,
    ocf_id: payload.id,
    payload,
  };
}

function response(rows: unknown[], total = rows.length) {
  return new Response(JSON.stringify(rows), {
    status: rows.length < total ? 206 : 200,
    headers: {
      "Content-Type": "application/json",
      "Content-Range": rows.length ? `0-${rows.length - 1}/${total}` : "*/0",
      "Preference-Applied": "handling=strict, count=exact, timezone=UTC",
    },
  });
}

let rows: ReturnType<typeof row>[];
let membership: (read: number) => typeof grant;
let grantReads: number;
const getUser = vi.fn();
const fetchMock = vi.fn<typeof fetch>(async (request, init) => {
  const url = new URL(String(request));
  expect(init?.method ?? "GET").toBe("GET");
  expect(url.searchParams.get("company_id")).toBe("eq." + companyId);
  expect(new Headers(init?.headers).get("Authorization")).toBe(
    "Bearer fake-caller-token",
  );
  if (url.pathname === "/rest/v1/memberships") {
    expect(url.searchParams.get("user_id")).toBe("eq." + userId);
    return response([membership(++grantReads)]);
  }
  expect(url.pathname).toBe("/rest/v1/ocf_objects");
  const head = rows.at(-1);
  if (url.searchParams.get("limit") === "1") {
    return response(
      head
        ? [
            {
              company_id: head.company_id,
              id: head.id,
              ledger_revision: head.ledger_revision,
              position: head.position,
            },
          ]
        : [],
      rows.length,
    );
  }
  expect(url.searchParams.get("ledger_revision")).toBe(
    "lte." + head?.ledger_revision,
  );
  return response(rows);
});

beforeEach(() => {
  vi.clearAllMocks();
  rows = records.map(row);
  grantReads = 0;
  membership = () => grant;
  vi.mocked(getEquityLedgerSession).mockResolvedValue({
    status: "authorized",
    companyId,
    userId,
    bearer: "Bearer fake-caller-token",
    expiry: Date.now() + 60_000,
  });
  createSessionClient.mockResolvedValue({ auth: { getUser } });
  getUser.mockResolvedValue({
    data: { user: { id: userId, is_anonymous: false } },
    error: null,
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const [request, init] of fetchMock.mock.calls) {
    expect(["/rest/v1/memberships", "/rest/v1/ocf_objects"]).toContain(
      new URL(String(request)).pathname,
    );
    expect(init?.method ?? "GET").toBe("GET");
  }
});

async function open(asOf: string | null = null) {
  const session = await openSimulatorSession(actor, asOf);
  if (!session.ok) throw new Error(session.code);
  return session;
}

function safes(input: ReturnType<typeof createSeriesAPreset>) {
  const { financing } = input.inputs;
  if (financing.kind !== "safes") throw new Error("Expected SAFE terms");
  return financing;
}

function ledgerInputs(asOf: string) {
  const envelope = createSeriesAPreset();
  envelope.inputs.baseline = {
    kind: "ledger",
    revision: "1",
    asOf,
    pool: {
      kind: "plan",
      holderId: "simulation-reserve",
      classId: "lumen-common",
      planId: "lumen-plan",
    },
  };
  const financing = safes(envelope);
  financing.round.participation = {
    mode: "included",
    holderIds: ["lumen-holder-safe-b"],
  };
  financing.instruments.forEach((instrument, index) => {
    const key = index === 0 ? "a" : "b";
    instrument.holderId = "lumen-holder-safe-" + key;
    instrument.safe.id = "lumen-security-safe-" + key;
  });
  return envelope;
}

it("computes the published example and recomputes editable buyer and round inputs", async () => {
  rows = [];
  const { binding, choices } = await open();
  expect(choices).toBeNull();
  expect(binding.selection).toMatchObject({
    ...actor,
    membershipId,
    membershipUpdatedAt: grant.updated_at,
    revision: "0",
  });
  const preset = createSeriesAPreset();
  const published = await runSimulatorSession(binding, preset);
  if (!published.ok || published.result.financing.kind !== "safes") {
    throw new Error("Expected the published SAFE result");
  }
  const { expected } = seriesA;
  expect(published.envelope).toEqual(preset);
  expect(published.result.financing.round.price).toBe(
    expected.financing.roundPriceUsd,
  );
  expect(published.result.financing.conversion.conversions).toMatchObject([
    { id: "safe-a", wholeShares: expected.safes["safe-a"].wholeShares },
    { id: "safe-b", wholeShares: expected.safes["safe-b"].wholeShares },
  ]);
  expect(published.result.ownership.before.fullyDilutedShares).toBe("10000000");
  expect(published.result.ownership.after.fullyDilutedShares).toBe("17946273");
  expect(published.result.ownership.after.availablePool.shares).toBe("1795000");
  const { round } = safes(preset);
  round.baseCash = "6000000";
  round.checks[0].holderId = "alternate-lead";
  const edited = await runSimulatorSession(binding, preset);
  if (!edited.ok) throw new Error(edited.code);
  expect(edited.result.ownership.after.fullyDilutedShares).toBe("18843587");
  expect(edited.result.ownership.after.holders).toContainEqual({
    id: "alternate-lead",
    shares: expected.financing.leadShares,
  });
  expect(published.envelope).toEqual(createSeriesAPreset());
  expect(getUser).toHaveBeenCalledTimes(6);
});

it("projects dated choices and simulates on the inclusive, exact ledger opening", async () => {
  const cutoff = "2025-09-01";
  const previous = await open("2025-08-31");
  expect(previous.choices?.instruments).toEqual([]);
  const { binding, choices } = await open(cutoff);
  expect(choices?.pools).toContainEqual({
    planId: "lumen-plan",
    classIds: ["lumen-common"],
    availableShares: "450000",
  });
  expect(choices?.instruments).toContainEqual({
    securityId: "lumen-security-safe-a",
    holderId: "lumen-holder-safe-a",
    instrumentType: "SAFE",
    principal: { amount: "200000", currency: "USD" },
  });
  expect(JSON.stringify(choices)).not.toContain("sourceIds");

  const envelope = ledgerInputs(cutoff);
  const run = await runSimulatorSession(binding, envelope);
  if (!run.ok) throw new Error(run.code);
  expect(run).toEqual({
    ok: true,
    selection: binding.selection,
    envelope,
    result: expect.objectContaining({
      baseline: expect.objectContaining({
        source: envelope.inputs.baseline,
        grantedShares: "300000",
      }),
      ownership: expect.objectContaining({
        before: expect.objectContaining({ fullyDilutedShares: "10000000" }),
      }),
    }),
  });
  expect(JSON.stringify(run)).not.toContain("payload");

  await expect(
    runSimulatorSession(binding, ledgerInputs("2025-08-31")),
  ).resolves.toEqual({ ok: false, code: "changed" });
  expect(await runSimulatorSession(binding, createSeriesAPreset())).toEqual({
    ok: false,
    code: "changed",
  });
  const { baseline } = envelope.inputs;
  if (baseline.kind !== "ledger") throw new Error("Expected ledger terms");
  baseline.revision = "2";
  expect(await runSimulatorSession(binding, envelope)).toEqual({
    ok: false,
    code: "changed",
  });
});

it("denies another company, a substituted grant and a changed ledger revision", async () => {
  const { binding } = await open();
  const envelope = createSeriesAPreset();
  const { selection } = binding;
  await expect(
    runSimulatorSession(
      { ...binding, selection: { ...selection, companyId: otherId } },
      envelope,
    ),
  ).resolves.toEqual({ ok: false, code: "forbidden" });
  await expect(
    runSimulatorSession(
      { ...binding, selection: { ...selection, membershipId: otherId } },
      envelope,
    ),
  ).resolves.toEqual({ ok: false, code: "changed" });

  rows = [
    ...rows,
    {
      ...row({ id: "new-holder", object_type: "STAKEHOLDER" }, rows.length),
      ledger_revision: "2",
      position: 1,
    },
  ];
  await expect(runSimulatorSession(binding, envelope)).resolves.toEqual({
    ok: false,
    code: "changed",
  });
});

it("binds the question opening and confirmation to the original verified session", async () => {
  const signal = new AbortController().signal;
  const fingerprint = simulatorSessionFingerprint("Bearer fake-caller-token");
  const opened = await openSimulatorSession(actor, null, signal, fingerprint);
  if (!opened.ok) throw new Error(opened.code);
  expect(await recheckSimulatorSession(opened.binding, signal)).toEqual({
    ok: true,
  });

  vi.mocked(getEquityLedgerSession).mockResolvedValue({
    status: "authorized",
    companyId,
    userId,
    bearer: "Bearer replacement-caller-token",
    expiry: Date.now() + 60_000,
  });

  await expect(
    recheckSimulatorSession(opened.binding, signal),
  ).resolves.toEqual({ ok: false, code: "unauthenticated" });
  await expect(
    runSimulatorSession(opened.binding, createSeriesAPreset(), signal),
  ).resolves.toEqual({ ok: false, code: "unauthenticated" });
  await expect(
    openSimulatorSession(actor, null, signal, fingerprint),
  ).resolves.toEqual({ ok: false, code: "unauthenticated" });
});

it("denies a foreign row even when the ledger head itself belongs to the company", async () => {
  rows[0] = { ...rows[0], company_id: otherId };
  await expect(openSimulatorSession(actor, manifest.as_of)).resolves.toEqual({
    ok: false,
    code: "unavailable",
  });
});

it.each([null, "2025-09-01"])(
  "denies scope loss during a simulation on cutoff %s",
  async (date) => {
    const { binding } = await open(date);
    const input = date === null ? createSeriesAPreset() : ledgerInputs(date);
    const revoked = { ...grant, workspace_scopes: [] };
    grantReads = 0;
    membership = (read) => (read <= 3 ? grant : revoked);
    await expect(runSimulatorSession(binding, input)).resolves.toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(grantReads).toBe(4);
  },
);

it("denies simulation to a counsel member with ledger read permission", async () => {
  membership = () => ({ ...grant, role: "counsel" });
  await expect(openSimulatorSession(actor, null)).resolves.toEqual({
    ok: false,
    code: "forbidden",
  });
});

it("rejects invalid cutoffs, injected outputs and oversized or unsupported envelopes", async () => {
  await expect(openSimulatorSession(actor, "2025-02-29")).resolves.toEqual({
    ok: false,
    code: "invalid_request",
  });
  const { binding } = await open();
  const input = createSeriesAPreset();
  const oversized = createSeriesAPreset();
  const { baseline } = oversized.inputs;
  if (baseline.kind !== "hypothetical") throw new Error("Expected a preset");
  baseline.holders.push(
    ...Array.from({ length: 600 }, (_, index) => ({
      id: "x".repeat(100) + index,
      shares: "0",
    })),
  );
  const unsupported = {
    ...input,
    inputs: {
      ...input.inputs,
      financing: {
        ...input.inputs.financing,
        pool: {
          kind: "target",
          timing: "post-money",
          targetAvailableFraction: "0.1",
        },
      },
    },
  };
  const readOutput = vi.fn();
  const injectedAccessor = Object.defineProperty({ ...input }, "result", {
    enumerable: true,
    get: readOutput,
  });

  fetchMock.mockClear();
  for (const invalid of [
    { ...input, version: 2 },
    { ...input, result: {} },
    { ...input, ledger: { records } },
    injectedAccessor,
    oversized,
    unsupported,
  ]) {
    await expect(runSimulatorSession(binding, invalid)).resolves.toEqual({
      ok: false,
      code: "invalid_scenario_input",
    });
  }
  expect(fetchMock).not.toHaveBeenCalled();
  expect(readOutput).not.toHaveBeenCalled();
});

it("leaves unsupported ledger terms and foreign instruments to T40 validation", async () => {
  const { binding } = await open(manifest.as_of);
  const envelope = ledgerInputs(manifest.as_of);
  const financing = safes(envelope);
  const priced = {
    ...envelope,
    inputs: {
      ...envelope.inputs,
      financing: {
        kind: "priced",
        pool: financing.pool,
        round: financing.round,
      },
    },
  };
  await expect(runSimulatorSession(binding, priced)).resolves.toEqual({
    ok: false,
    code: "invalid_scenario_terms",
  });
  financing.instruments[0].safe.id = "foreign-instrument";
  await expect(runSimulatorSession(binding, envelope)).resolves.toEqual({
    ok: false,
    code: "invalid_scenario_terms",
  });
});
