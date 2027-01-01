import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { grantsFixture } from "../../e2e/equity-grants-fixture";
import {
  considerGrantPacket,
  readGrantPacket,
  type GrantSignatureHandoff,
} from "./grant-packet";
import { EquityLedgerReadError } from "./ledger-read";
import { resolvePostedGrantSigningSource } from "./posted-grant-signing-source";

const {
  getSessionUser,
  readBoundEquityLedgerWithEvidence,
  grantSignatureHandoff,
} = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  readBoundEquityLedgerWithEvidence: vi.fn(),
  grantSignatureHandoff:
    vi.fn<(request: GrantSignatureHandoff) => "signing_unavailable">(),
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
const representativeName = "Fictional company representative";

function fixture({
  quantity = grant.quantity,
  address = email,
  signer = true,
  institution = false,
  version = instrument,
}: {
  quantity?: string;
  address?: string;
  signer?: boolean;
  institution?: boolean;
  version?: typeof instrument | null;
} = {}) {
  const records = [...grantsFixture.objects, fixedStock];
  const emails = [{ email_type: "BUSINESS", email_address: address }];
  const objects = records.map((record, index) => {
    const payload =
      record.id === holderA.id && signer
        ? {
            ...record,
            ...(institution
              ? {
                  primary_contact: {
                    name: { legal_name: representativeName },
                    emails,
                  },
                }
              : { stakeholder_type: "INDIVIDUAL", contact_info: { emails } }),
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

const cutoff = "2025-07-20T09:21:10.123456Z";
const postingId = "d0000000-0000-4000-8000-000000000001";
const personId = "d0000000-0000-4000-8000-000000000002";
const representativeAuthority = {
  kind: "delegation",
  organizationId: "d0000000-0000-4000-8000-000000000006",
  recordId: "d0000000-0000-4000-8000-000000000007",
  version: "2025-07-01T09:21:10.123456Z",
  evidenceDocumentId: "d0000000-0000-4000-8000-000000000008",
  evidenceVersionId: "d0000000-0000-4000-8000-000000000009",
  expiresAt: "2025-08-01T00:00:00.000000Z",
} as const;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => {
        if (left === right) return 0;
        return left < right ? -1 : 1;
      })
      .map(([key, item]) => [key, canonical(item)]),
  );
}

async function confirmedGrant(id = rowId, institution = false) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(cutoff));
  const snapshot = fixture({ institution });
  readBoundEquityLedgerWithEvidence.mockResolvedValue({ selection, snapshot });
  const { binding } = await currentReview(id);
  await expect(considerGrantPacket(binding, choose())).resolves.toBe(
    "signing_unavailable",
  );
  const [request] = grantSignatureHandoff.mock.calls[0];
  grantSignatureHandoff.mockClear();

  const stakeholder = snapshot.objects.find(
    ({ ocf_id }) => ocf_id === holderA.id,
  )!;
  const holder = {
    companyId,
    stakeholderRowId: stakeholder.id,
    stakeholderId: holderA.id,
    personId,
    legalName: institution ? representativeName : holderA.name.legal_name,
    email,
    instrument,
    contactRecordId: "d0000000-0000-4000-8000-000000000003",
    contactRevisionId: "d0000000-0000-4000-8000-000000000004",
    contactEvidenceVersionId: "d0000000-0000-4000-8000-000000000005",
    mailboxBindingId: "d0000000-0000-4000-8000-000000000010",
    authority: institution
      ? representativeAuthority
      : { kind: "self", organizationId: null },
  };
  const source = { companyId, workspaceScope: "equity", privileged: false };
  const observations = {
    cutoff,
    selection,
    posting: {
      companyId,
      issuanceRowId: id,
      postingId,
      issuancePostingId: postingId,
      postedRevision: "1",
      transactionId: request.packet.issuance.record.id,
      securityId: request.packet.issuance.record.security_id,
    },
    sources: [
      { ...source, ...instrument, kind: "instrument" },
      { ...source, ...consent, kind: "corporate-consent" },
    ],
    originalHolder: structuredClone(holder),
    currentHolder: structuredClone(holder),
  };
  return { confirmation: { request, cutoff }, observations, snapshot };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([rowId, fixedStockRowId])(
  "resolves the exact posted origin from a confirmed packet %#",
  async (id) => {
    const { confirmation, observations, snapshot } = await confirmedGrant(id);
    const { request } = confirmation;
    const expectedDigest = createHash("sha256")
      .update(JSON.stringify(canonical(request.packet)), "utf8")
      .digest("hex");
    expect(request.review.packetSha256).toBe(expectedDigest);

    // Reopening on another day uses the original packet's UTC cutoff.
    vi.setSystemTime(new Date("2025-07-21T00:00:00Z"));
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const result = await resolvePostedGrantSigningSource(
      confirmation,
      observations,
    );
    await expect(
      resolvePostedGrantSigningSource(confirmation, observations),
    ).resolves.toEqual(result);
    expect(result).toMatchObject({
      ok: true,
      value: {
        kind: "posted-equity-grant",
        companyId,
        binding: {
          cutoff,
          ledgerRevision: "1",
          issuanceRowId: id,
          postingId,
          transactionId: observations.posting.transactionId,
          securityId: observations.posting.securityId,
          issuerId: request.packet.issuer.id,
          stakeholderRowId: observations.currentHolder.stakeholderRowId,
          stakeholderId: holderA.id,
          packet: {
            schemaVersion: 1,
            action: "request_grant_signature",
            sha256: expectedDigest,
          },
          sourceReviewer: {
            userId,
            membershipId: selection.membershipId,
            membershipUpdatedAt: selection.membershipUpdatedAt,
          },
          sources: {
            instrument: {
              documentId: instrument.document_id,
              documentVersionId: instrument.document_version_id,
            },
            corporateConsent: {
              documentId: consent.document_id,
              documentVersionId: consent.document_version_id,
            },
          },
        },
        holder: {
          personId,
          contactRevisionId: observations.currentHolder.contactRevisionId,
        },
      },
    });
    expect(result.ok && result.value.holder).not.toHaveProperty("email");
    expect(result.ok && result.value.holder).not.toHaveProperty("legalName");
    expect(readBoundEquityLedgerWithEvidence).toHaveBeenLastCalledWith(
      { mode: "continuation", selection },
      expect.any(Function),
    );
    const postedEvidence = snapshot.postedEvidence.find(
      (row) => row.transaction_row_id === id,
    );
    expect(postedEvidence).toMatchObject({
      instrument,
      consent,
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(grantSignatureHandoff).not.toHaveBeenCalled();
  },
);

it("rejects changes to the typed digest, cutoff and packet bytes", async () => {
  const { confirmation, observations } = await confirmedGrant();
  const { request } = confirmation;
  await expect(
    resolvePostedGrantSigningSource(
      {
        ...confirmation,
        request: {
          ...request,
          packet: { ...request.packet, restrictedStock: true },
        },
      },
      observations,
    ),
  ).resolves.toMatchObject({ ok: false, code: "changed" });
  const digest = "0".repeat(64);
  await expect(
    resolvePostedGrantSigningSource(
      {
        ...confirmation,
        request: {
          ...request,
          idempotencyKey: digest,
          review: { ...request.review, packetSha256: digest },
        },
      },
      observations,
    ),
  ).resolves.toMatchObject({ ok: false, code: "changed" });
  await expect(
    resolvePostedGrantSigningSource(confirmation, {
      ...observations,
      cutoff: "2025-07-20T09:21:10.123455Z",
    }),
  ).resolves.toMatchObject({ ok: false, code: "changed" });
});

it.each([
  { postingId: rowId },
  { issuanceRowId: fixedStockRowId },
  { transactionId: fixedStock.id },
  { securityId: fixedStock.security_id },
  { postedRevision: "2" },
  { companyId: personId },
])("rejects a swapped posting coordinate %#", async (posting) => {
  const { confirmation, observations } = await confirmedGrant();
  await expect(
    resolvePostedGrantSigningSource(confirmation, {
      ...observations,
      posting: { ...observations.posting, ...posting },
    }),
  ).resolves.toMatchObject({ ok: false, code: "changed" });
});

it("rejects a successor, future issuance and unposted row", async () => {
  const { confirmation, observations, snapshot } = await confirmedGrant();
  const { request } = confirmation;
  const successor = snapshot.objects.find(
    (row) => row.ocf_id === grantsFixture.awardSuccessor.id,
  )!;
  for (const rowId of [successor.id, personId]) {
    await expect(
      resolvePostedGrantSigningSource(
        {
          ...confirmation,
          request: { ...request, review: { ...request.review, rowId } },
        },
        observations,
      ),
    ).resolves.toMatchObject({ ok: false, code: "changed" });
  }
  const early = "2024-05-31T12:00:00.000000Z";
  const earlyPacket = { ...request.packet, asOf: early.slice(0, 10) };
  const digest = createHash("sha256")
    .update(JSON.stringify(canonical(earlyPacket)), "utf8")
    .digest("hex");
  await expect(
    resolvePostedGrantSigningSource(
      {
        cutoff: early,
        request: {
          ...request,
          packet: earlyPacket,
          idempotencyKey: digest,
          review: { ...request.review, packetSha256: digest },
        },
      },
      { ...observations, cutoff: early },
    ),
  ).resolves.toMatchObject({ ok: false, code: "changed" });
});

it("checks the exact admin grant and live ledger revision", async () => {
  const { confirmation, observations, snapshot } = await confirmedGrant();
  getSessionUser.mockResolvedValue({ id: userId, is_anonymous: true });
  await expect(
    resolvePostedGrantSigningSource(confirmation, observations),
  ).resolves.toMatchObject({
    ok: false,
    code: "denied",
  });
  getSessionUser.mockResolvedValue({ id: personId, is_anonymous: false });
  await expect(
    resolvePostedGrantSigningSource(confirmation, observations),
  ).resolves.toMatchObject({
    ok: false,
    code: "denied",
  });
  getSessionUser.mockResolvedValue({ id: userId, is_anonymous: false });
  const changedReads = [
    { selection: { ...selection, role: "member" }, snapshot },
    { selection: { ...selection, membershipUpdatedAt: cutoff }, snapshot },
    { selection: { ...selection, workspaceScopes: ["equity"] }, snapshot },
    { selection, snapshot: { ...snapshot, companyId: personId } },
    {
      selection: { ...selection, revision: "2" },
      snapshot: { ...snapshot, revision: "2" },
    },
  ];
  for (const read of changedReads) {
    readBoundEquityLedgerWithEvidence.mockResolvedValue(read);
    await expect(
      resolvePostedGrantSigningSource(confirmation, observations),
    ).resolves.toMatchObject({
      ok: false,
      code: "changed",
    });
  }
});

it("reconciles the pinned instrument and independent consent", async () => {
  const { confirmation, observations, snapshot } = await confirmedGrant();
  const [instrumentRead, consentRead] = observations.sources;
  await expect(
    resolvePostedGrantSigningSource(confirmation, {
      ...observations,
      sources: [
        instrumentRead,
        { ...consentRead, document_version_id: personId },
      ],
    }),
  ).resolves.toMatchObject({ ok: false, code: "invalid_evidence" });
  await expect(
    resolvePostedGrantSigningSource(confirmation, {
      ...observations,
      sources: [{ ...instrumentRead, privileged: true }, consentRead],
    }),
  ).resolves.toMatchObject({ ok: false });
  const swappedEvidence = snapshot.postedEvidence.map((item) =>
    item.transaction_row_id === rowId
      ? { ...item, transaction_row_id: fixedStockRowId }
      : item,
  );
  readBoundEquityLedgerWithEvidence.mockResolvedValue({
    selection,
    snapshot: { ...snapshot, postedEvidence: swappedEvidence },
  });
  await expect(
    resolvePostedGrantSigningSource(confirmation, observations),
  ).resolves.toMatchObject({
    ok: false,
    code: "changed",
  });
});

it("checks independent contact data and institutional authority", async () => {
  const { confirmation, observations } = await confirmedGrant(rowId, true);
  await expect(
    resolvePostedGrantSigningSource(confirmation, observations),
  ).resolves.toMatchObject({
    ok: true,
    value: { holder: { personId, authority: representativeAuthority } },
  });
  const { originalHolder } = observations;
  for (const currentHolder of [
    { ...originalHolder, contactRevisionId: personId },
    {
      ...originalHolder,
      authority: { ...representativeAuthority, version: cutoff },
    },
  ]) {
    await expect(
      resolvePostedGrantSigningSource(confirmation, {
        ...observations,
        currentHolder,
      }),
    ).resolves.toMatchObject({ ok: false, code: "invalid_party" });
  }
  for (const holder of [
    { ...originalHolder, email: "another-fictional-contact@example.test" },
    { ...originalHolder, legalName: holderA.name.legal_name },
    { ...originalHolder, authority: { kind: "self", organizationId: null } },
    {
      ...originalHolder,
      authority: { ...representativeAuthority, expiresAt: cutoff },
    },
  ]) {
    await expect(
      resolvePostedGrantSigningSource(confirmation, {
        ...observations,
        originalHolder: holder,
        currentHolder: holder,
      }),
    ).resolves.toMatchObject({ ok: false, code: "invalid_party" });
  }
  expect(grantSignatureHandoff).not.toHaveBeenCalled();
});
