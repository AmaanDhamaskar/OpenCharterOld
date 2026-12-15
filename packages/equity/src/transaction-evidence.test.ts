import { expect, it } from "vitest";
import type { OcfJsonObject } from "./ocf/json-input.ts";
import { computeProposalIdentity } from "./ocf/proposal-identity.ts";
import { buildOcfIndex } from "./ocf/reference-index.ts";
import type { ProposalReviewSummary } from "./review-metadata.ts";
import { parsePendingEquityProposal } from "./review-proposal.ts";
import { reconcileTransactionEvidence } from "./transaction-evidence.ts";

const uuid = (value: number) =>
  "00000000-0000-4000-8000-" + value.toString(16).padStart(12, "0");
const companyId = uuid(1);
const day = "2026-01-02";
const timestamp = "2026-01-02T04:05:06.123456+00:00";
const issuer = {
  id: "issuer",
  object_type: "ISSUER",
  legal_name: "Fictional Issuer",
  country_of_formation: "US",
  formation_date: "2026-01-01",
};
const holder = {
  id: "holder",
  object_type: "STAKEHOLDER",
  stakeholder_type: "INSTITUTION",
  name: { legal_name: "Fictional Holder" },
};
const adjustment = {
  id: "adjustment",
  object_type: "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT",
  date: day,
  issuer_id: issuer.id,
  new_shares_authorized: "100",
};
const relationship = {
  id: "relationship",
  object_type: "CE_STAKEHOLDER_RELATIONSHIP",
  date: day,
  stakeholder_id: holder.id,
  relationship_started: "INVESTOR",
};
const status = {
  id: "status",
  object_type: "CE_STAKEHOLDER_STATUS",
  date: day,
  stakeholder_id: holder.id,
  new_status: "ACTIVE",
};
const instrument = {
  document_id: uuid(20),
  document_version_id: uuid(21),
};
const consent = {
  document_id: uuid(20),
  document_version_id: uuid(22),
};
const unavailable = {
  ok: false,
  code: "snapshot_mismatch",
  message: "Posted evidence does not match the Equity ledger snapshot.",
};
const invalidProposal = {
  ok: false,
  code: "invalid_proposal",
  message: "Proposed evidence does not match the Equity posting batch.",
};

function row(
  payload: OcfJsonObject & { id: string; object_type: string },
  position: number,
  revision = 1,
) {
  return {
    id: uuid(10_000 * revision + position),
    company_id: companyId,
    ledger_revision: String(revision),
    position,
    source: "native",
    ocf_id: payload.id,
    object_type: payload.object_type,
    payload,
  };
}

function posted(
  transaction: ReturnType<typeof row>,
  links: { instrument?: typeof instrument; consent?: typeof consent } = {},
) {
  return {
    transaction_row_id: transaction.id,
    transaction_id: transaction.ocf_id,
    instrument: links.instrument ?? null,
    consent: links.consent ?? null,
  };
}

const objects = [
  row(issuer, 1),
  row(status, 2),
  row(holder, 3),
  row(adjustment, 4),
  row(relationship, 1, 2),
];
const evidence = [
  posted(objects[1], { consent }),
  posted(objects[3]),
  posted(objects[4], { instrument }),
];
const snapshot = {
  companyId,
  revision: "2",
  objects,
  postedEvidence: evidence,
};
const empty = { companyId, revision: "0", objects: [], postedEvidence: [] };

function link(transaction_id: string, kind: "instrument" | "consent") {
  return {
    transaction_id,
    kind,
    ...(kind === "instrument" ? instrument : consent),
  };
}

function verifyProposal(
  contents: readonly OcfJsonObject[],
  evidence: readonly OcfJsonObject[],
  expected_revision = "2",
  intent: "post_native" | "import_ocf" = "post_native",
) {
  const import_context =
    intent === "import_ocf"
      ? {
          ocf_version: "1.2.1",
          issuer_id: issuer.id,
          package_sha256: "ab".repeat(32),
          as_of: day,
          generated_at: timestamp,
        }
      : null;
  const input = {
    companyId,
    requestId: uuid(2),
    submissionId: uuid(3),
    actorId: uuid(4),
    membershipId: uuid(5),
    membershipUpdatedAt: timestamp,
    proposedAt: timestamp,
    intent,
    expectedRevision: expected_revision,
    objects: contents,
    evidence,
    importContext: import_context,
  };
  const digests = computeProposalIdentity(input);
  if (!digests.ok) throw new Error(digests.message);

  const identity = {
    company_id: companyId,
    actor_id: uuid(6),
    membership_id: uuid(7),
    membership_updated_at: timestamp,
    expected_revision,
  };
  const summary: ProposalReviewSummary = {
    company_id: companyId,
    expected_revision,
    intent,
    request_id: input.requestId,
    submission_id: input.submissionId,
    proposed_by: input.actorId,
    proposer_membership_id: input.membershipId,
    proposer_membership_updated_at: timestamp,
    proposed_at: timestamp,
    source: intent === "import_ocf" ? "external" : "native",
    batch_size: contents.length,
    batch_sha256: digests.value.batchSha256,
    review_sha256: digests.value.reviewSha256,
  };
  const detail = {
    ...identity,
    ...summary,
    objects: contents,
    evidence,
    evidence_count: evidence.length,
    import_context,
  };
  const result = parsePendingEquityProposal(
    Buffer.from(JSON.stringify(detail)),
    { identity, summary },
  );
  if (!result) throw new Error("Expected verified synthetic proposal");
  return result;
}

it("preserves ledger order and independent posted absences", () => {
  const history = objects.map(({ payload }) => payload);
  expect(buildOcfIndex(history, day).ok).toBe(true);
  expect(reconcileTransactionEvidence(empty)).toEqual({ ok: true, value: [] });
  expect(reconcileTransactionEvidence(snapshot)).toEqual({
    ok: true,
    value: [
      {
        transaction_id: status.id,
        transaction_row_id: objects[1].id,
        instrument: null,
        consent,
      },
      {
        transaction_id: adjustment.id,
        transaction_row_id: objects[3].id,
        instrument: null,
        consent: null,
      },
      {
        transaction_id: relationship.id,
        transaction_row_id: objects[4].id,
        instrument,
        consent: null,
      },
    ],
  });
});

it("joins an initial import using exact IDs and its batch order", () => {
  const variants = ["__proto__", "constructor", " status ", "é", "e\u0301"];
  const updates = variants.map((id) => ({ ...status, id }));
  const contents = [issuer, holder, relationship, ...updates, adjustment];
  const proposal = verifyProposal(
    contents,
    [
      link(adjustment.id, "consent"),
      link(variants[4], "instrument"),
      link(relationship.id, "instrument"),
      link(variants[0], "consent"),
      link(variants[0], "instrument"),
    ],
    "0",
    "import_ocf",
  );
  expect(buildOcfIndex(proposal.objects, day).ok).toBe(true);
  expect(reconcileTransactionEvidence(empty, proposal)).toEqual({
    ok: true,
    value: [
      [relationship.id, instrument, null],
      [variants[0], instrument, consent],
      [variants[1], null, null],
      [variants[2], null, null],
      [variants[3], null, null],
      [variants[4], instrument, null],
      [adjustment.id, null, consent],
    ].map(([transaction_id, instrument, consent]) => ({
      transaction_id,
      transaction_row_id: null,
      instrument,
      consent,
    })),
  });
});

it("appends an incremental batch and freezes copied links and views", () => {
  const transaction = { ...adjustment, id: "new-adjustment" };
  const proposal = verifyProposal(
    [transaction],
    [link(transaction.id, "instrument"), link(transaction.id, "consent")],
  );
  const currentInstrument = { ...instrument };
  const prior = {
    ...snapshot,
    postedEvidence: [
      ...evidence.slice(0, -1),
      posted(objects[4], { instrument: currentInstrument }),
    ],
  };
  expect(
    buildOcfIndex(
      [...objects.map(({ payload }) => payload), ...proposal.objects],
      day,
    ).ok,
  ).toBe(true);
  const result = reconcileTransactionEvidence(prior, proposal);
  if (!result.ok) throw new Error(result.message);
  expect(result.value.map(({ transaction_id }) => transaction_id)).toEqual([
    status.id,
    adjustment.id,
    relationship.id,
    transaction.id,
  ]);
  expect(result.value[3]).toEqual({
    transaction_id: transaction.id,
    transaction_row_id: null,
    instrument,
    consent,
  });
  currentInstrument.document_version_id = uuid(90);
  proposal.evidence[0].document_version_id = uuid(91);
  expect(result.value[2].instrument).toEqual(instrument);
  expect(result.value[3].instrument).toEqual(instrument);
  expect(Object.isFrozen(result.value)).toBe(true);
  for (const view of result.value) {
    expect(Object.isFrozen(view)).toBe(true);
    if (view.instrument) expect(Object.isFrozen(view.instrument)).toBe(true);
    if (view.consent) expect(Object.isFrozen(view.consent)).toBe(true);
  }
});

it("rejects incomplete and contradictory posted snapshots", () => {
  for (const postedEvidence of [
    [...evidence].reverse(),
    evidence.slice(1),
    [evidence[0], evidence[0], evidence[2]],
    [{ ...evidence[0], transaction_row_id: uuid(80) }, ...evidence.slice(1)],
    [{ ...evidence[0], transaction_id: "STATUS" }, ...evidence.slice(1)],
    [
      { ...evidence[0], transaction_row_id: objects[2].id },
      ...evidence.slice(1),
    ],
    [...evidence, posted(objects[2])],
    [
      {
        ...evidence[0],
        consent: { ...consent, document_id: uuid(80) + "\n" },
      },
      ...evidence.slice(1),
    ],
    [
      evidence[0],
      evidence[1],
      { ...evidence[2], instrument: { ...consent, document_id: uuid(80) } },
    ],
  ]) {
    expect(
      reconcileTransactionEvidence({ ...snapshot, postedEvidence }),
    ).toEqual(unavailable);
  }
  for (const rows of [
    [...objects].reverse(),
    objects.filter((_, index) => index !== 2),
    [{ ...objects[0], id: objects[1].id }, ...objects.slice(1)],
    [{ ...objects[0], company_id: uuid(80) }, ...objects.slice(1)],
    [{ ...objects[0], ocf_id: "foreign-issuer" }, ...objects.slice(1)],
  ]) {
    expect(
      reconcileTransactionEvidence({ ...snapshot, objects: rows }),
    ).toEqual(unavailable);
  }
  expect(reconcileTransactionEvidence({ ...snapshot, revision: "3" })).toEqual(
    unavailable,
  );
  expect(
    reconcileTransactionEvidence({
      ...snapshot,
      objects: [...objects].reverse(),
      postedEvidence: [...evidence].reverse(),
    }),
  ).toEqual(unavailable);
});

it("rejects links outside the exact proposed batch", () => {
  const change = { ...status, id: "new-status" };
  const newHolder = { ...holder, id: "new-holder" };
  const proposal = verifyProposal(
    [change, newHolder],
    [link(change.id, "consent")],
  );
  const [source] = proposal.evidence;
  for (const transaction_id of [
    status.id,
    newHolder.id,
    objects[1].id,
    "NEW-STATUS",
    " new-status ",
    "__proto__",
    "constructor",
  ]) {
    expect(
      reconcileTransactionEvidence(snapshot, {
        ...proposal,
        evidence: [{ ...source, transaction_id }],
      }),
    ).toEqual(invalidProposal);
  }
  for (const candidate of [
    { ...proposal, company_id: uuid(80) },
    { ...proposal, expected_revision: "02" },
    { ...proposal, objects: [proposal.objects[0], proposal.objects[0]] },
    {
      ...proposal,
      objects: [
        { ...proposal.objects[0], id: adjustment.id },
        proposal.objects[1],
      ],
    },
    { ...proposal, evidence_count: 0 },
    { ...proposal, evidence: [source, source], evidence_count: 2 },
    { ...proposal, evidence: [{ ...source, document_id: uuid(80) }] },
  ]) {
    expect(reconcileTransactionEvidence(snapshot, candidate)).toEqual(
      invalidProposal,
    );
  }
});

it("rejects oversized input collections before joining them", () => {
  const overLimit = {
    ok: false,
    code: "input_limit",
    message: "The Equity evidence join exceeds its input limits.",
  };
  expect(
    reconcileTransactionEvidence({
      ...snapshot,
      objects: Array.from({ length: 5_001 }, () => objects[0]),
    }),
  ).toEqual(overLimit);
  const proposal = verifyProposal([{ ...status, id: "new-status" }], []);
  const tooManyLinks = Array.from({ length: 8_193 }, () =>
    link("new-status", "consent"),
  );
  expect(
    reconcileTransactionEvidence(snapshot, {
      ...proposal,
      evidence: tooManyLinks,
      evidence_count: tooManyLinks.length,
    }),
  ).toEqual(overLimit);
});
