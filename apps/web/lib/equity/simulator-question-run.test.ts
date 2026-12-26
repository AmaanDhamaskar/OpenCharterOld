import {
  parseSimulationEnvelope,
  simulateScenario,
} from "@opencharter/equity/server";
import { beforeEach, expect, it, vi } from "vitest";
import { confirmSimulatorQuestion } from "./simulator-question-run";
import {
  runSimulatorSession,
  type SimulatorBinding,
} from "./simulator-session";

vi.mock("server-only", () => ({}));
vi.mock("./simulator-session", () => ({ runSimulatorSession: vi.fn() }));

const binding: SimulatorBinding = {
  asOf: null,
  selection: {
    companyId: "10000000-0000-4000-8000-000000000001",
    userId: "10000000-0000-4000-8000-000000000002",
    membershipId: "10000000-0000-4000-8000-000000000003",
    membershipUpdatedAt: "2026-01-01T12:00:00.123456+00:00",
    role: "member",
    workspaceScopes: ["equity"],
    revision: "0",
  },
};

function confirmedTerms() {
  const form = new FormData();
  for (const [field, value] of Object.entries({
    confirmed: "yes",
    cash: "4000000",
    valuation: "22000000",
    valuationBasis: "pre-money",
    poolKind: "fixed",
    poolValue: "1000000",
    poolTiming: "pre-money",
    leadCash: "3000000",
  })) {
    form.set(field, value);
  }
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
});

it("runs the engine on edited terms and the original binding", async () => {
  vi.mocked(runSimulatorSession).mockImplementation(async (_binding, input) => {
    const parsed = parseSimulationEnvelope(input);
    if (!parsed.ok) throw new Error(parsed.code);
    const run = simulateScenario(parsed.value);
    if (!run.ok) return { ok: false, code: run.code };
    return {
      ok: true,
      selection: binding.selection,
      envelope: parsed.value,
      result: run.value,
    };
  });
  const run = await confirmSimulatorQuestion(binding, confirmedTerms());
  if (!run.ok) throw new Error(run.code);
  expect(runSimulatorSession).toHaveBeenCalledTimes(1);
  expect(vi.mocked(runSimulatorSession).mock.calls[0][0]).toBe(binding);
  expect(run.result.financing.round.price).toBe("2");
  expect(run.result.ownership.after.fullyDilutedShares).toBe("13000000");
  expect(run.result.ownership.after.holders).toContainEqual({
    id: "lead-investor",
    shares: "1500000",
  });
});

it("passes the minimum fraction and propagates authority denial", async () => {
  vi.mocked(runSimulatorSession).mockResolvedValue({
    ok: false,
    code: "forbidden",
  });
  const form = confirmedTerms();
  form.set("poolKind", "minimum");
  form.set("poolValue", "12.125");
  form.set("poolTiming", "post-money");
  const signal = new AbortController().signal;
  const transport = { checkBeforeFetch: vi.fn(), requestFetch: vi.fn() };
  await expect(
    confirmSimulatorQuestion(binding, form, signal, transport),
  ).resolves.toEqual({ ok: false, code: "forbidden" });
  expect(runSimulatorSession).toHaveBeenCalledWith(
    binding,
    expect.objectContaining({
      inputs: expect.objectContaining({
        financing: expect.objectContaining({
          pool: {
            kind: "target",
            timing: "post-money",
            targetAvailableFraction: "0.12125",
          },
        }),
      }),
    }),
    signal,
    transport,
  );
});

it("denies missing confirmation, duplicates and injected values", async () => {
  const absent = confirmedTerms();
  absent.delete("confirmed");
  const duplicate = confirmedTerms();
  duplicate.append("cash", "2");
  const unsupported = confirmedTerms();
  unsupported.set("poolValue", "1.5");
  const injected = confirmedTerms();
  injected.append("companyId", "fictional");
  injected.append("result", "42");
  injected.append("approval", "true");
  for (const form of [absent, duplicate, unsupported, injected]) {
    await expect(confirmSimulatorQuestion(binding, form)).resolves.toEqual({
      ok: false,
      code: "invalid_scenario_input",
    });
  }
  expect(runSimulatorSession).not.toHaveBeenCalled();
});
