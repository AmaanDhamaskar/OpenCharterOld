import { beforeEach, expect, it, vi } from "vitest";
import {
  commitSavedScenario,
  createSavedScenarioIntent,
  readSaveCandidates,
  recoverSavedScenario,
} from "./saved-scenarios";
import { createSeriesAPreset } from "./simulator-preset";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  replay: vi.fn(),
  save: vi.fn(),
  recover: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getSessionUser: vi.fn() }));
vi.mock("../workspace/membership", () => ({
  getWorkspaceMembership: vi.fn(),
}));
vi.mock("./private-scenario-reader", () => ({
  listPrivateScenarios: mocks.list,
  replayPrivateScenarios: mocks.replay,
}));
vi.mock("./scenario-save", () => ({
  savePrivateScenario: mocks.save,
  recoverPrivateScenarioSave: mocks.recover,
}));

const companyId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const originalId = "10000000-0000-4000-8000-000000000003";
const candidateId = "10000000-0000-4000-8000-000000000004";
const draft = {
  selection: {
    companyId,
    userId,
    membershipId: "10000000-0000-4000-8000-000000000005",
    membershipUpdatedAt: "2026-12-01T12:00:00.123456+00:00",
    revision: "9007199254740993",
    role: "admin",
    workspaceScopes: [],
  },
  envelope: createSeriesAPreset(),
  originalId,
} satisfies Parameters<typeof createSavedScenarioIntent>[0];

function namedIntent() {
  const intent = createSavedScenarioIntent(draft, "Fictional scenario");
  if (!intent) throw new Error("Invalid test intent");
  return intent;
}

beforeEach(() => {
  vi.resetAllMocks();
});

it("binds the exact draft and name to independent explicit confirmations", async () => {
  expect(createSavedScenarioIntent(draft, " Fictional scenario")).toBeNull();
  const intent = namedIntent();
  expect(namedIntent().save.submissionId).not.toBe(intent.save.submissionId);

  await expect(commitSavedScenario(intent, [])).resolves.toEqual({
    status: "unconfirmed",
  });
  await expect(commitSavedScenario(intent, ["yes", "yes"])).resolves.toEqual({
    status: "unconfirmed",
  });
  expect(mocks.replay).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();

  mocks.replay.mockResolvedValue({
    scenarios: [{ metadata: { ledger_revision: draft.selection.revision } }],
  });
  mocks.save.mockResolvedValue({ status: "saved", id: candidateId });
  await expect(commitSavedScenario(intent, ["yes"])).resolves.toEqual({
    status: "saved",
    id: candidateId,
  });
  expect(mocks.replay).toHaveBeenCalledExactlyOnceWith({
    companyId,
    userId,
    scenarioIds: [originalId],
  });
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith(intent.save);
  expect(intent.save).toMatchObject({
    actor: {
      companyId,
      userId,
      membershipUpdatedAt: draft.selection.membershipUpdatedAt,
    },
    confirmed: true,
    revision: draft.selection.revision,
    name: "Fictional scenario",
    envelope: draft.envelope,
  });
});

it("denies a duplicate when its original is inaccessible or revision mismatches", async () => {
  const intent = namedIntent();
  mocks.replay.mockRejectedValueOnce(new Error("Fictional access refusal"));
  await expect(commitSavedScenario(intent, ["yes"])).resolves.toEqual({
    status: "forbidden",
  });
  mocks.replay.mockResolvedValue({
    scenarios: [{ metadata: { ledger_revision: "0" } }],
  });
  await expect(commitSavedScenario(intent, ["yes"])).resolves.toEqual({
    status: "stale_revision",
  });
  expect(mocks.save).not.toHaveBeenCalled();
});

it("checks audited recovery candidates without sending a second save", async () => {
  const intent = namedIntent();
  mocks.replay.mockResolvedValue({
    scenarios: [{ metadata: { ledger_revision: draft.selection.revision } }],
  });
  mocks.save.mockResolvedValue({ status: "ambiguous" });
  await expect(commitSavedScenario(intent, ["yes"])).resolves.toEqual({
    status: "ambiguous",
  });
  const match = {
    id: candidateId,
    name: intent.save.name,
    ledger_revision: intent.save.revision,
  };
  mocks.list.mockResolvedValue({
    scenarios: [match, { ...match, ledger_revision: "0" }],
    nextAfterId: candidateId,
  });
  mocks.recover.mockResolvedValue({ status: "matched", id: candidateId });
  await expect(readSaveCandidates(intent, originalId)).resolves.toEqual({
    candidates: [match],
    nextAfterId: candidateId,
  });
  expect(mocks.list).toHaveBeenCalledExactlyOnceWith({
    companyId,
    userId,
    afterId: originalId,
  });
  await expect(recoverSavedScenario(intent, candidateId)).resolves.toEqual({
    status: "matched",
    id: candidateId,
  });
  expect(mocks.recover).toHaveBeenCalledExactlyOnceWith(
    intent.save,
    candidateId,
  );
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith(intent.save);
});
