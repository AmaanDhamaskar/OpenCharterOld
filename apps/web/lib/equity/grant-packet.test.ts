import { beforeEach, expect, it, vi } from "vitest";
import { grantsFixture } from "../../e2e/equity-grants-fixture";
import { considerGrantPacket, readGrantPacket } from "./grant-packet";
import { EquityLedgerReadError } from "./ledger-read";

const {
  getSessionUser,
  readBoundEquityLedgerWithEvidence,
  grantSignatureHandoff,
} = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  readBoundEquityLedgerWithEvidence: vi.fn(),
  grantSignatureHandoff: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getSessionUser }));
vi.mock("./grant-signature-handoff", () => ({ grantSignatureHandoff }));
vi.mock("./ledger-read", async () => {
  const { EquityLedgerReadError } =
    await import("@opencharter/core/server/equity-ledger");
  return { EquityLedgerReadError, readBoundEquityLedgerWithEvidence };
});

const companyId = "a0000000-0000-4000-8000-000000000001";
const userId = "a0000000-0000-4000-8000-000000000002";
const selection = {
  companyId,
  userId,
  membershipId: "a0000000-0000-4000-8000-000000000003",
  membershipUpdatedAt: "2026-01-01T00:00:00.000001+00:00",
  revision: "1",
  role: "admin",
  workspaceScopes: [],
};
const instrument = {
  document_id: "c0000000-0000-4000-8000-000000000001",
  document_version_id: "c0000000-0000-4000-8000-000000000002",
};
const consent = {
  document_id: "c0000000-0000-4000-8000-000000000003",
  document_version_id: "c0000000-0000-4000-8000-000000000004",
};
const { fixedGrant, fixedStock, grant, holderA, stock } = grantsFixture;
const email = "fictional-grantee@example.test";

function fixture({
  quantity = grant.quantity,
  address = email,
  signer = true,
  version = instrument,
}: {
  quantity?: string;
  address?: string;
  signer?: boolean;
  version?: typeof instrument | null;
} = {}) {
  const records = [...grantsFixture.objects, fixedStock];
  const objects = records.map((record, index) => {
    const payload =
      record.id === holderA.id && signer
        ? {
            ...record,
            stakeholder_type: "INDIVIDUAL",
            contact_info: {
              emails: [{ email_type: "BUSINESS", email_address: address }],
            },
          }
        : record.id === grant.id
          ? { ...record, quantity }
          : record;
    return {
      id: `b0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      company_id: companyId,
      ocf_id: payload.id,
      object_type: payload.object_type,
      ledger_revision: "1",
      position: index + 1,
      source: "native",
      payload,
    };
  });
  const postedEvidence = objects
    .filter(({ object_type }) => object_type.startsWith("TX_"))
    .map(({ id, ocf_id }) => ({
      transaction_id: ocf_id,
      transaction_row_id: id,
      instrument:
        ocf_id === grant.id || ocf_id === fixedStock.id ? version : null,
      consent: ocf_id === grant.id || ocf_id === fixedStock.id ? consent : null,
    }));
  return { companyId, revision: "1", objects, postedEvidence };
}

const rowId = fixture().objects.find(({ ocf_id }) => ocf_id === grant.id)!.id;
const stockRowId = fixture().objects.find(
  ({ ocf_id }) => ocf_id === stock.id,
)!.id;

const fixedStockRowId = fixture().objects.find(
  ({ ocf_id }) => ocf_id === fixedStock.id,
)!.id;
const fixedRowId = fixture().objects.find(
  ({ ocf_id }) => ocf_id === fixedGrant.id,
)!.id;

function choose(decision = "confirm") {
  const form = new FormData();
  form.set("decision", decision);
  return form;
}

async function currentReview(id = rowId) {
  const review = await readGrantPacket(companyId, id);
  if (!review) throw new Error("Expected a fictional grant packet.");
  return review;
}

beforeEach(() => {
  vi.resetAllMocks();
  grantSignatureHandoff.mockReturnValue("signing_unavailable");
  getSessionUser.mockResolvedValue({ id: userId, is_anonymous: false });
  readBoundEquityLedgerWithEvidence.mockResolvedValue({
    selection,
    snapshot: fixture(),
  });
});

it("binds the exact grant, parties, terms and source versions", async () => {
  const first = await currentReview();
  expect(first.packet).toMatchObject({
    action: "request_grant_signature",
    companyId,
    revision: "1",
    holder: { id: holderA.id },
    recipient: { stakeholderId: holderA.id, email },
    issuance: { record: grant, instrument, consent },
    terms: { id: grant.vesting_terms_id },
  });
  expect(first.packet.events.map((event) => event.transaction_id)).toContain(
    grantsFixture.acceleration.id,
  );
  expect(await currentReview()).toEqual(first);
  const { packet: explicitStock } = await currentReview(stockRowId);
  expect(explicitStock).toMatchObject({
    restrictedStock: true,
    issuance: { record: stock },
  });
  expect(explicitStock.stockInstallments).toBeUndefined();
});

it("keeps the original option schedule through and after expiry", async () => {
  const { packet } = await currentReview(fixedRowId);
  expect(packet).toMatchObject({
    issuance: { record: fixedGrant },
    expiresOn: "2025-07-15",
    awardInstallments: [
      { date: "2025-07-01", quantity: "3" },
      { date: "2025-08-01", quantity: "9" },
    ],
  });
});

it("carries the original stock schedule in the reviewed handoff", async () => {
  const { packet, binding } = await currentReview(fixedStockRowId);
  expect(packet).toMatchObject({
    restrictedStock: true,
    issuance: { record: fixedStock },
    stockInstallments: [
      { date: "2025-07-01", quantity: "1" },
      { date: "2025-08-01", quantity: "3" },
    ],
  });
  await expect(considerGrantPacket(binding, choose())).resolves.toBe(
    "signing_unavailable",
  );
  expect(grantSignatureHandoff).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      packet,
      review: binding,
      idempotencyKey: binding.packetSha256,
    }),
  );
});

it("passes the exact request and reuses its idempotency key", async () => {
  const { packet, binding } = await currentReview();
  const request = {
    action: "request_grant_signature",
    idempotencyKey: binding.packetSha256,
    review: binding,
    packet,
    recipient: {
      stakeholderId: holderA.id,
      legalName: holderA.name.legal_name,
      email,
    },
    document: instrument,
    corporateConsent: consent,
  };

  async function retryReview() {
    await expect(considerGrantPacket(binding, choose())).resolves.toBe(
      "signing_unavailable",
    );
    expect(readBoundEquityLedgerWithEvidence).toHaveBeenLastCalledWith(
      { mode: "continuation", selection },
      expect.any(Function),
    );
  }

  await retryReview();
  await retryReview();
  expect(grantSignatureHandoff.mock.calls).toEqual([[request], [request]]);
});

it.each([
  { quantity: "41" },
  {
    version: {
      ...instrument,
      document_version_id: "c0000000-0000-4000-8000-000000000005",
    },
  },
  { version: null },
  { address: "fictional-other-grantee@example.test" },
])("requires another review after changed draft input %#", async (delta) => {
  const { binding } = await currentReview();
  readBoundEquityLedgerWithEvidence.mockResolvedValue({
    selection,
    snapshot: fixture(delta),
  });
  const changed = await currentReview();
  expect(changed.binding.packetSha256).not.toBe(binding.packetSha256);
  await expect(considerGrantPacket(binding, choose())).resolves.toBe("changed");
  expect(grantSignatureHandoff).not.toHaveBeenCalled();
});

it.each([
  ["changed", "changed"],
  ["forbidden", "denied"],
  ["unauthenticated", "denied"],
] as const)("stops a review when authority is %s", async (code, status) => {
  const { binding } = await currentReview();
  readBoundEquityLedgerWithEvidence.mockRejectedValue(
    new EquityLedgerReadError(code),
  );
  await expect(considerGrantPacket(binding, choose())).resolves.toBe(status);
  expect(grantSignatureHandoff).not.toHaveBeenCalled();
});

it("denies nonadmins and rejects unconfirmed submissions", async () => {
  const { binding } = await currentReview();
  const form = choose("decline");
  await expect(considerGrantPacket(binding, form)).resolves.toBe("declined");
  form.append("decision", "confirm");
  await expect(considerGrantPacket(binding, form)).resolves.toBe("denied");
  await expect(considerGrantPacket(binding, new FormData())).resolves.toBe(
    "denied",
  );

  readBoundEquityLedgerWithEvidence.mockResolvedValue({
    selection: { ...selection, role: "member" },
    snapshot: fixture(),
  });
  await expect(readGrantPacket(companyId, rowId)).resolves.toBeNull();
  await expect(considerGrantPacket(binding, choose())).resolves.toBe("denied");
  expect(grantSignatureHandoff).not.toHaveBeenCalled();
});

it.each([{ signer: false }, { version: null }])(
  "keeps an incomplete draft out of the handoff %#",
  async (missing) => {
    readBoundEquityLedgerWithEvidence.mockResolvedValue({
      selection,
      snapshot: fixture(missing),
    });
    const { binding } = await currentReview();
    await expect(considerGrantPacket(binding, choose())).resolves.toBe(
      "incomplete",
    );
    expect(grantSignatureHandoff).not.toHaveBeenCalled();
  },
);
