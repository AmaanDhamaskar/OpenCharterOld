import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { getEquityWorkerSession } from "../auth/session";
import { EquitySessionBinding } from "./index";
import { readEquityProposalSelection } from "./ledger-read";
import { preparePendingGrantEquityCandidate } from "./pending-grant-equity-candidate";
import {
  actor,
  draft,
  fixture,
  holder as originalHolder,
  issuer as originalIssuer,
  option,
  records,
  rsa,
  snapshot,
  uuid,
} from "./pending-grant-signing-source.fixture";
import { preparePendingGrantSigningSource } from "./pending-grant-signing-source";
import { submitEquityProposal } from "./proposal-submission";
import { postEquityWorker } from "./transport";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getEquityWorkerSession: vi.fn() }));
vi.mock("./ledger-read", () => ({ readEquityProposalSelection: vi.fn() }));
vi.mock("./transport", () => ({ postEquityWorker: vi.fn() }));

const post = vi.mocked(postEquityWorker);
const institutionalHolder = {
  ...originalHolder,
  stakeholder_type: "INSTITUTION",
  name: { legal_name: "Fictional Institutional Holder" },
  primary_contact: {
    name: { legal_name: "Fictional Authorized Representative" },
    emails: [
      { email_type: "BUSINESS", email_address: "delegate@example.test" },
    ],
  },
};

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

function signedFixture(
  issuance: Parameters<typeof fixture>[0] = option,
  holderRecord: (typeof records)[number] = originalHolder,
  importedIssuerId?: string,
) {
  const { request, context } = fixture(
    issuance,
    records.map((row) => (row.id === originalHolder.id ? holderRecord : row)),
  );
  if (importedIssuerId !== undefined) {
    for (const row of context.current.snapshot.objects) {
      row.source = "external";
      if (row.object_type === "ISSUER") {
        row.ocf_id = importedIssuerId;
        row.payload.id = importedIssuerId;
      }
    }
  }
  const prepared = preparePendingGrantSigningSource(request, context);
  if (!prepared.ok) throw new Error(prepared.code);
  const { kind, companyId, binding, nativeSourceBytes } = prepared.value;
  const origin = { kind, companyId, ...binding };
  const review = {
    companyId,
    envelopeId: uuid(30),
    reviewRevisionId: uuid(31),
    reviewRevisionNumber: 3,
    purpose: "signing",
    mode: "standard",
    reviewCommitment: "a".repeat(64),
  };
  const signing = {
    review,
    origin,
    send: {
      action: "approve_send",
      administrator: {
        ...origin.sourceReviewer,
        userId: uuid(32),
        membershipId: uuid(33),
      },
      operationId: uuid(34),
      evidenceId: uuid(35),
      decidedAt: "2024-03-01T11:00:00Z",
      eventSequence: 8,
      eventDigest: "b".repeat(64),
    },
    instrument: { ...origin.sources.instrument, documentSlot: 2 },
    instrumentBinding: "c".repeat(64),
    signingCheckpoint: { count: 16, head: "d".repeat(64) },
    attemptId: uuid(36),
    manifestSha256: "e".repeat(64),
  };
  const holder = {
    role: "holder",
    partyId: origin.stakeholderId,
    assignmentId: uuid(40),
    personId: uuid(41),
    principalId: uuid(42),
    organizationId: null,
    mailboxBindingId: uuid(43),
    contactRecordId: uuid(44),
    contactRevisionId: uuid(45),
    contactEvidenceVersionId: uuid(46),
    deliveryContactVersionId: uuid(47),
    authority: null,
    requiresInstrumentSignature: true,
    expiresAt: null,
  };
  const issuer = {
    ...holder,
    role: "issuer",
    partyId: origin.issuerId,
    assignmentId: uuid(50),
    personId: uuid(51),
    principalId: uuid(52),
    organizationId: uuid(53),
    mailboxBindingId: uuid(54),
    contactRecordId: uuid(55),
    contactRevisionId: uuid(56),
    contactEvidenceVersionId: uuid(57),
    deliveryContactVersionId: uuid(58),
    authority: {
      kind: "appointment",
      recordId: uuid(59),
      version: "2024-02-28T10:10:11.987654Z",
      evidenceDocumentId: uuid(60),
      evidenceVersionId: uuid(61),
    },
    expiresAt: "2024-04-01T00:00:00Z",
  };
  const publication = {
    review,
    state: "published",
    completionId: uuid(70),
    checkpoint: { count: 17, head: "f".repeat(64) },
    certificate: {
      resourceId: uuid(71),
      ciphertextVersionId: uuid(72),
      frameSha256: "1".repeat(64),
    },
    finalInstrument: {
      documentSlot: 2,
      issuanceReceiptId: uuid(73),
      resourceId: uuid(74),
      ciphertextVersionId: uuid(75),
      frameSha256: "2".repeat(64),
      coveredSha256: "3".repeat(64),
      fileSha256: "4".repeat(64),
      envelopeKeyVersion: 3,
    },
  };
  const reservation = {
    companyId,
    grantId: binding.grantId,
    grantRevisionId: binding.grantRevisionId,
    grantRevisionNumber: binding.grantRevisionNumber,
    ledgerRevision: binding.ledgerRevision,
    transactionId: binding.transactionId,
    securityId: binding.securityId,
  };
  const submissionId = uuid(80);
  const {
    documentSlot,
    issuanceReceiptId,
    resourceId,
    ciphertextVersionId,
    fileSha256,
  } = publication.finalInstrument;
  return {
    request,
    context,
    nativeSourceBytes,
    authenticated: {
      frozen: structuredClone({ review, origin, nativeSourceBytes }),
      signing: structuredClone(signing),
      reviewedRoster: structuredClone({ review, parties: [holder, issuer] }),
      currentRoster: structuredClone({
        review,
        parties: [issuer, holder],
        asOf: "2024-03-02T00:00:00Z",
      }),
      completion: structuredClone({ signing, nativeSourceBytes, publication }),
      publication: structuredClone(publication),
      reservations: [{ ...reservation, state: "active" }],
      candidateSubmissionId: submissionId,
      submissions: [
        {
          ...reservation,
          state: "reserved",
          completionId: publication.completionId,
          submissionId,
          proposer: { ...origin.sourceReviewer },
        },
      ],
      deposit: {
        companyId,
        review: structuredClone(review),
        proposer: { ...origin.sourceReviewer },
        completionId: publication.completionId,
        documentId: uuid(81),
        documentVersionId: uuid(82),
        documentSlot,
        issuanceReceiptId,
        resourceId,
        ciphertextVersionId,
        fileSha256,
        workspaceScope: "equity",
        privileged: false,
        mediaType: "application/pdf",
        provenance: "standard-signing-publication",
      },
    },
  };
}

function arrangeSubmission() {
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:4210");
  const bearer = "Bearer synthetic-fixture-token";
  const expiry = Date.now() + 600_000;
  const membership = {
    company_id: actor.companyId,
    user_id: actor.userId,
    id: actor.membershipId,
    updated_at: actor.membershipUpdatedAt,
    role: actor.role,
    workspace_scopes: actor.workspaceScopes,
  };
  vi.mocked(readEquityProposalSelection).mockResolvedValue({
    selection: structuredClone(actor),
    readSession: new EquitySessionBinding(bearer, expiry),
  });
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockReturnValue(
      Object.assign(Promise.resolve({ data: membership, error: null }), {
        setHeader: vi.fn(),
      }),
    ),
  };
  vi.mocked(getEquityWorkerSession).mockResolvedValue({
    status: "authorized",
    companyId: actor.companyId,
    bearer,
    expiry,
    verified: {
      user: { id: actor.userId, is_anonymous: false },
      client: { from: vi.fn().mockReturnValue(query) },
    },
  } as unknown as Awaited<ReturnType<typeof getEquityWorkerSession>>);
}

it.each([
  { label: "option", issuance: option },
  { label: "direct RSA", issuance: rsa },
  {
    label: "option with a long imported issuer ID",
    issuance: option,
    importedIssuerId: ` ${"é".repeat(255)} `,
  },
])(
  "submits the exact native candidate for $label through isolated doubles",
  async ({ issuance, importedIssuerId }) => {
    const { request, context, authenticated, nativeSourceBytes } =
      signedFixture(issuance, originalHolder, importedIssuerId);
    const expectedEvidence = [
      {
        transaction_id: issuance.id,
        kind: "instrument",
        document_id: uuid(81),
        document_version_id: uuid(82),
      },
      { ...request.evidence[1] },
    ];
    const result = preparePendingGrantEquityCandidate(
      request,
      context,
      authenticated,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.code);
    const { submission, transaction, provenance } = result.value;
    expect(post).not.toHaveBeenCalled();
    expect(submission.bytes).toEqual(nativeSourceBytes);
    expect(submission.evidence).toEqual(expectedEvidence);
    expect(provenance.signing.origin.issuerId).toBe(
      importedIssuerId ?? originalIssuer.id,
    );
    expect(provenance.originalInstrument).toEqual({
      documentId: uuid(20),
      documentVersionId: uuid(21),
    });
    expect(transaction).toEqual({
      transaction_id: issuance.id,
      transaction_row_id: null,
      instrument: { document_id: uuid(81), document_version_id: uuid(82) },
      consent: { document_id: uuid(22), document_version_id: uuid(23) },
    });

    authenticated.frozen.nativeSourceBytes.fill(0);
    authenticated.completion.nativeSourceBytes.fill(0);
    authenticated.deposit.documentVersionId = uuid(99);
    request.evidence[1].document_id = uuid(99);
    Object.assign(context.current.selection, { revision: "2" });
    expect(submission.bytes).toEqual(nativeSourceBytes);
    expect(submission.evidence[1].document_id).toBe(uuid(22));
    expect(submission.selection.revision).toBe("1");

    arrangeSubmission();
    const sourceFrame = Buffer.from(nativeSourceBytes).toString("base64url");
    const wireIdentity = {
      company_id: actor.companyId,
      actor_id: actor.userId,
      membership_id: actor.membershipId,
      membership_updated_at: actor.membershipUpdatedAt,
      expected_revision: actor.revision,
      submission_id: uuid(80),
    };
    const command = {
      ...wireIdentity,
      command: "propose_native",
      intent: "post_native",
      evidence: expectedEvidence,
      objects_base64url: sourceFrame,
      submission_sha256: createHash("sha256")
        .update(
          JSON.stringify([
            "opencharter.equity.submission.v1",
            "propose_native",
            "post_native",
            actor.companyId,
            actor.userId,
            actor.membershipId,
            actor.membershipUpdatedAt,
            actor.revision,
            uuid(80),
            sourceFrame,
            expectedEvidence.map(
              ({ transaction_id, kind, document_id, document_version_id }) => [
                transaction_id,
                kind,
                document_id,
                document_version_id,
              ],
            ),
          ]),
        )
        .digest("hex"),
    };
    const receipt = {
      ...wireIdentity,
      intent: command.intent,
      request_id: uuid(83),
      proposed_at: "2024-03-02T10:00:00.123456+00:00",
      batch_sha256: "5".repeat(64),
      review_sha256: "6".repeat(64),
    };
    post.mockImplementation(async (_endpoint, _bearer, body) => {
      expect(JSON.parse(Buffer.from(body).toString())).toEqual(command);
      return Buffer.from(
        JSON.stringify({
          command: command.command,
          submission_sha256: command.submission_sha256,
          receipt,
        }),
      );
    });
    await expect(submitEquityProposal(submission)).resolves.toEqual({
      status: "proposed",
      receipt,
    });
    expect(post).toHaveBeenCalledTimes(1);
  },
);

type SignedFixture = ReturnType<typeof signedFixture>;

const denials: [string, (value: SignedFixture) => void][] = [
  [
    "wrong party",
    ({ authenticated }) => {
      authenticated.currentRoster.parties[0].personId = uuid(99);
    },
  ],
  [
    "new contact revision",
    ({ authenticated }) => {
      authenticated.currentRoster.parties[0].contactRevisionId = uuid(99);
    },
  ],
  [
    "changed party authority",
    ({ authenticated }) => {
      const issuer = authenticated.currentRoster.parties.find(
        ({ role }) => role === "issuer",
      );
      if (!issuer?.authority) throw new Error("Missing fixture authority.");
      Object.assign(issuer.authority, { recordId: uuid(99) });
    },
  ],
  [
    "expired party authority",
    ({ authenticated }) => {
      authenticated.currentRoster.asOf = "2024-04-01T00:00:00Z";
    },
  ],
  [
    "wrong tenant",
    ({ authenticated }) => {
      authenticated.signing.review.companyId = uuid(99);
    },
  ],
  [
    "changed frozen bytes",
    ({ authenticated }) => {
      authenticated.frozen.nativeSourceBytes[0] ^= 1;
    },
  ],
  [
    "changed completion bytes",
    ({ authenticated }) => {
      authenticated.completion.nativeSourceBytes[0] ^= 1;
    },
  ],
  [
    "changed source digest",
    ({ authenticated }) => {
      Object.assign(authenticated.completion.signing.origin, {
        nativeSourceSha256: "0".repeat(64),
      });
    },
  ],
  [
    "different pending revision",
    ({ authenticated }) => {
      authenticated.signing.origin.grantRevisionId = uuid(99);
    },
  ],
  [
    "wrong proposer",
    ({ context }) => {
      Object.assign(context.current.selection, { userId: uuid(99) });
    },
  ],
  [
    "ineligible original consent",
    ({ context }) => {
      const [instrumentRead, consentRead] = context.current.sources;
      context.current.sources = [
        instrumentRead,
        { ...consentRead, document_version_id: uuid(99) },
      ];
    },
  ],
  [
    "grant drift",
    ({ request }) => {
      request.grantId = uuid(99);
    },
  ],
  [
    "ledger drift",
    ({ context }) => {
      context.current.snapshot = {
        ...context.current.snapshot,
        revision: "2",
      };
    },
  ],
  [
    "retired reservation",
    ({ authenticated }) => {
      authenticated.reservations[0].state = "retired";
    },
  ],
  [
    "conflicting reservation",
    ({ authenticated }) => {
      authenticated.reservations.push({
        ...authenticated.reservations[0],
        grantId: uuid(99),
      });
    },
  ],
  [
    "conflicting submission",
    ({ authenticated }) => {
      authenticated.submissions[0].submissionId = uuid(99);
    },
  ],
  [
    "sealed mode",
    ({ authenticated }) => {
      authenticated.signing.review.mode = "sealed";
    },
  ],
  [
    "posted source",
    ({ authenticated }) => {
      Object.assign(authenticated.signing.origin, {
        kind: "posted-equity-grant",
      });
    },
  ],
  [
    "already posted OCF award",
    ({ context, nativeSourceBytes }) => {
      const [posted] = JSON.parse(
        new TextDecoder().decode(nativeSourceBytes),
      ) as typeof records;
      context.current.snapshot = snapshot([...records, posted]);
    },
  ],
  [
    "crossed review",
    ({ authenticated }) => {
      authenticated.completion.signing.review.reviewRevisionId = uuid(99);
    },
  ],
  [
    "crossed send decision",
    ({ authenticated }) => {
      authenticated.completion.signing.send.operationId = uuid(99);
    },
  ],
  [
    "different T279 binding",
    ({ authenticated }) => {
      authenticated.completion.signing.instrumentBinding = "0".repeat(64);
    },
  ],
  [
    "different T284 commitment",
    ({ authenticated }) => {
      authenticated.completion.signing.manifestSha256 = "0".repeat(64);
    },
  ],
  [
    "incomplete publication",
    ({ authenticated }) => {
      authenticated.publication.state = "staged";
    },
  ],
  [
    "wrong completion checkpoint",
    ({ authenticated }) => {
      authenticated.publication.checkpoint.count++;
    },
  ],
  [
    "wrong completion deposit",
    ({ authenticated }) => {
      authenticated.deposit.completionId = uuid(99);
    },
  ],
  [
    "wrong final version",
    ({ authenticated }) => {
      authenticated.deposit.ciphertextVersionId = uuid(99);
    },
  ],
  [
    "wrong issuance",
    ({ authenticated }) => {
      authenticated.deposit.issuanceReceiptId = uuid(99);
    },
  ],
  [
    "wrong instrument slot",
    ({ authenticated }) => {
      authenticated.deposit.documentSlot = 1;
    },
  ],
  [
    "wrong PDF digest",
    ({ authenticated }) => {
      authenticated.deposit.fileSha256 = "0".repeat(64);
    },
  ],
  [
    "unsigned deposit",
    ({ authenticated }) => {
      authenticated.deposit.provenance = "upload";
    },
  ],
  [
    "privileged deposit",
    ({ authenticated }) => {
      authenticated.deposit.privileged = true;
    },
  ],
  [
    "consent swap",
    ({ authenticated }) => {
      Object.assign(
        authenticated.completion.signing.origin.sources.corporateConsent,
        { documentVersionId: uuid(99) },
      );
    },
  ],
  [
    "changed exact amount",
    ({ request }) => {
      request.draftBytes = draft([
        { ...option, exercise_price: { amount: "0.125", currency: "USD" } },
      ]);
    },
  ],
  [
    "caller supplied eligibility",
    ({ authenticated }) => {
      Object.assign(authenticated, { eligible: true });
    },
  ],
];

it.each(denials)("keeps %s out of the submission path", (_label, mutate) => {
  const value = signedFixture();
  mutate(value);
  expect(
    preparePendingGrantEquityCandidate(
      value.request,
      value.context,
      value.authenticated,
    ),
  ).toEqual({ ok: false, code: "unavailable" });
  expect(post).not.toHaveBeenCalled();
});

it.each([
  {
    label: "an issuer for a different OCF party",
    role: "issuer",
    changes: { partyId: "another-issuer" },
  },
  {
    label: "an institution claiming self-authority",
    role: "holder",
    changes: { organizationId: uuid(99) },
  },
  {
    label: "an issuer without an institution or representative authority",
    role: "issuer",
    changes: { organizationId: null, authority: null },
  },
  {
    label: "a holder without an instrument signature",
    role: "holder",
    changes: { requiresInstrumentSignature: false },
  },
  {
    label: "the stakeholder in an unrelated role",
    role: "holder",
    changes: { role: "other" },
  },
])("rejects matching rosters with $label", ({ role, changes }) => {
  const { request, context, authenticated } = signedFixture();
  for (const { parties } of [
    authenticated.reviewedRoster,
    authenticated.currentRoster,
  ]) {
    const party = parties.find((entry) => entry.role === role);
    if (!party) throw new Error("Missing fixture party.");
    Object.assign(party, changes);
  }
  expect(
    preparePendingGrantEquityCandidate(request, context, authenticated),
  ).toEqual({ ok: false, code: "unavailable" });
});

it.each([
  { holderRecord: institutionalHolder, accepted: true },
  { holderRecord: originalHolder, accepted: false },
])(
  "checks delegation for the original $holderRecord.stakeholder_type holder",
  ({ holderRecord, accepted }) => {
    const { request, context, authenticated } = signedFixture(
      option,
      holderRecord,
    );
    for (const { parties } of [
      authenticated.reviewedRoster,
      authenticated.currentRoster,
    ]) {
      const holder = parties.find(({ role }) => role === "holder");
      if (!holder) throw new Error("Missing fixture holder.");
      Object.assign(holder, {
        organizationId: uuid(91),
        authority: {
          kind: "delegation",
          recordId: uuid(92),
          version: "2024-02-29T12:00:00Z",
          evidenceDocumentId: uuid(93),
          evidenceVersionId: uuid(94),
        },
      });
    }
    expect(
      preparePendingGrantEquityCandidate(request, context, authenticated).ok,
    ).toBe(accepted);
  },
);

it("rejects self-authority for an institutional OCF holder", () => {
  const { request, context, authenticated } = signedFixture(
    option,
    institutionalHolder,
  );
  expect(
    preparePendingGrantEquityCandidate(request, context, authenticated),
  ).toEqual({ ok: false, code: "unavailable" });
});
