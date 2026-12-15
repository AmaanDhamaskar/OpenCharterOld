import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import { getEquityWorkerSession } from "../../../../lib/auth/session";
import { decideHolderMapping } from "../../../../lib/equity/holder-mapping";
import { lookupHolderAccess } from "./actions";
import { openHolderAccess } from "./server";

vi.mock("server-only", () => ({}));
vi.mock("../../../../lib/auth/session", () => ({
  getEquityWorkerSession: vi.fn(),
}));
vi.mock("../../../../lib/equity/ledger-read", () => ({
  readBoundEquityLedger: vi.fn(async () => ({
    selection: {
      companyId,
      userId: actorId,
      membershipId: id(102),
      membershipUpdatedAt: updatedAt,
      role: "admin",
      revision: "1",
    },
    snapshot: {
      objects: [
        {
          id: stakeholderId,
          ocf_id: "fictional-stakeholder",
          object_type: "STAKEHOLDER",
          payload: { name: { legal_name: "Fictional Stakeholder" } },
        },
      ],
    },
  })),
}));
vi.mock("../../../../lib/equity/holder-mapping", () => ({
  decideHolderMapping: vi.fn(),
  readHolderMapping: vi.fn(async () => ({
    kind: "admin",
    mapping: {
      mapping_id: id(103),
      recipient_membership_id: id(4),
      recipient_membership_updated_at: updatedAt,
      recipient_verified: true,
      stakeholder_id: stakeholderId,
    },
    revision: "1",
  })),
}));

function id(value: number) {
  return `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
}

const companyId = id(100);
const actorId = id(101);
const stakeholderId = id(104);
const updatedAt = "2026-12-01T08:30:00.123456+00:00";
const targetEmail = "fictional-recipient@example.test";

function mockRoster({ duplicate = false } = {}) {
  const roster = [1, 2, 3, 4].map((n) => ({
    id: id(n),
    user_id: id(10 + n),
    email:
      n === 4 || (duplicate && n === 2)
        ? targetEmail
        : `fictional-member-${n}@example.test`,
    role: "member",
    updated_at: updatedAt,
  }));
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const filter = new URL(String(input)).searchParams.get("id");
    const rows = filter?.startsWith("eq.")
      ? roster.filter(({ id }) => id === filter.slice(3))
      : roster.filter(({ id }) => !filter || id > filter.slice(3));
    return Response.json(rows.slice(0, 2));
  });
  const client = createClient(
    "https://example.test",
    "synthetic-publishable-key",
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch },
    },
  );
  vi.mocked(getEquityWorkerSession).mockResolvedValue({
    status: "authorized",
    companyId,
    bearer: "Bearer synthetic-caller",
    expiry: Date.now() + 60_000,
    verified: {
      client,
      user: {
        id: actorId,
        aud: "authenticated",
        created_at: updatedAt,
        app_metadata: {},
        user_metadata: {},
        is_anonymous: false,
      },
    },
  });
  return fetch;
}

beforeEach(() => {
  vi.clearAllMocks();
});

it("finds a capped-page match and confirms the empty page", async () => {
  const fetch = mockRoster();
  const workspace = await openHolderAccess();
  const recipient = await workspace.findRecipient("email", targetEmail);
  const cursors = fetch.mock.calls.map(([url]) => {
    return new URL(String(url)).searchParams.get("id");
  });
  expect(recipient?.id).toBe(id(4));
  expect(cursors).toEqual([null, `gt.${id(2)}`, `gt.${id(4)}`]);
});

it("rejects an email with matches on different capped pages", async () => {
  const fetch = mockRoster({ duplicate: true });
  const workspace = await openHolderAccess();
  const recipient = await workspace.findRecipient("email", targetEmail);
  expect(recipient).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
  { name: "missing", entries: [] },
  { name: "wrong value", entries: ["no"] },
  { name: "duplicate values", entries: ["yes", "yes"] },
  { name: "file value", entries: [new File(["yes"], "approval.txt")] },
])("denies confirmation with $name approval", async ({ entries }) => {
  mockRoster();
  const lookup = new FormData();
  lookup.set("recipient", id(4));
  const review = await lookupHolderAccess(null, lookup);
  if (review?.kind !== "review") throw new Error("Expected a review");

  const form = new FormData();
  for (const entry of entries) form.append("approved", entry);

  await expect(review.confirm(null, form)).resolves.toBe("confirm");
  expect(getEquityWorkerSession).toHaveBeenCalledTimes(1);
  expect(decideHolderMapping).not.toHaveBeenCalled();
});
