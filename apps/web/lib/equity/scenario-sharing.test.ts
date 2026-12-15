import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  confirmedShare,
  prepareShareRequest,
  shareRequestId,
} from "./scenario-sharing";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("../auth/session", () => ({ getSessionUser: vi.fn() }));
vi.mock("../workspace/membership", () => ({
  getWorkspaceMembership: vi.fn(),
}));
vi.mock("./ledger-read", () => ({ openEquityLedgerSession: vi.fn() }));
vi.mock("./scenario-workspace-grant", () => ({
  readScenarioWorkspaceGrant: vi.fn(),
}));

const actor = {
  companyId: randomUUID(),
  userId: randomUUID(),
  membershipId: randomUUID(),
  membershipUpdatedAt: "2026-12-01T10:00:00.999999+00:00",
};
const recipient = {
  ...actor,
  userId: randomUUID(),
  membershipId: randomUUID(),
  membershipUpdatedAt: "2026-12-01T10:00:00.123456+00:00",
};
const snapshot = {
  name: "Fictional snapshot",
  id: randomUUID(),
  ledger_revision: "9007199254740993",
  engine_version: "v1",
  created_at: "2026-12-01T10:00:01Z",
};
const now = "2026-12-01T12:00:00Z";
const expiry = "2026-12-01T12:00:00.000001+00:00";

function request(reference: unknown, expiresAt = expiry) {
  const form = new FormData();
  form.set("recipient", JSON.stringify(reference));
  form.set("expiry", expiresAt);
  return form;
}

it("binds an exact snapshot, recipient grant and UTC expiry to a new request", () => {
  const form = request(recipient);
  const attempt = prepareShareRequest(actor, snapshot, form, now);
  expect(attempt?.actor).toEqual(actor);
  expect(attempt?.confirmation).toEqual({
    action: "request",
    scope: {
      company_id: actor.companyId,
      id: expect.any(String),
      scenario_id: snapshot.id,
      owner_id: actor.userId,
      owner_membership_id: actor.membershipId,
      owner_membership_updated_at: actor.membershipUpdatedAt,
      engine_version: snapshot.engine_version,
      ledger_revision: snapshot.ledger_revision,
      recipient_id: recipient.userId,
      recipient_membership_id: recipient.membershipId,
      recipient_membership_updated_at: recipient.membershipUpdatedAt,
      expires_at: expiry,
    },
  });
  expect(
    prepareShareRequest(actor, snapshot, form, now)?.confirmation.scope.id,
  ).not.toBe(attempt?.confirmation.scope.id);
});

it("rejects stale expiry, self-sharing, foreign and ambiguous references", () => {
  const repeated = request(recipient);
  repeated.append("recipient", JSON.stringify(recipient));
  for (const form of [
    repeated,
    request({ ...recipient, companyId: randomUUID() }),
    request({ ...recipient, membershipUpdatedAt: "invalid" }),
    request({ ...recipient, ignored: "unexpected data" }),
    request(actor),
    request(recipient, "2026-12-01T13:00:00+01:00"),
    request(recipient, now),
  ]) {
    expect(prepareShareRequest(actor, snapshot, form, now)).toBeNull();
  }
});

it("requires singular identifiers and an explicit checkbox confirmation", () => {
  const form = new FormData();
  expect(confirmedShare(form)).toBe(false);
  form.set("confirm", "yes");
  form.set("requestId", snapshot.id);
  expect(confirmedShare(form)).toBe(true);
  expect(shareRequestId(form)).toBe(snapshot.id);
  form.append("confirm", "yes");
  form.append("requestId", snapshot.id);
  expect(confirmedShare(form)).toBe(false);
  expect(shareRequestId(form)).toBeUndefined();
});
