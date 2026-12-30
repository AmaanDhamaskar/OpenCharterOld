// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { buildGuestNotice } from "./guest-notice.ts";
import {
  expiry,
  fixture,
  id,
  instant,
  linkedFixture,
  storedReview,
  type Fixture,
} from "./review-commitment.fixture.ts";

const unavailable = { success: false, code: "notice_unavailable" };
const logged = "Document access is logged.";
const evidence =
  "We record your verified signing identity, the time and the address observed by the service, when available, as private signing evidence.";

function setup(input = fixture()) {
  const stored = storedReview(input);
  const { assignments, context } = input.assignment;

  function access(index = 0) {
    const { companyId, envelopeId, reviewRevisionId, assignmentId, role } =
      assignments[index];
    return {
      scope: {
        companyId,
        envelopeId,
        reviewRevisionId,
        assignmentId,
        purpose: role === "signer" ? "sign" : "view",
        attemptId: null as string | null,
      },
      expiresAt: input.terms.expiresAt,
      checkedAt: instant,
    };
  }

  function fact(index: number, consentSequence: number, sequence: number) {
    const { assignmentId, principalId, contactVersionId } = assignments[index];
    const scope = {
      ...context,
      assignmentId,
      signerPrincipalId: principalId,
      contactVersionId,
      reviewCommitment: Buffer.from(stored.reviewCommitment).toString("hex"),
    };
    const consent = {
      ...scope,
      type: "consented",
      receiptId: id(1000 + index),
      evidenceId: id(1100 + index),
      consentVersion: 1,
      sequence: consentSequence,
    };
    return {
      consent,
      signature: {
        ...scope,
        type: "signed",
        receiptId: id(1200 + index),
        evidenceId: id(1300 + index),
        consentReceiptId: consent.receiptId,
        consentEvidenceId: consent.evidenceId,
        sequence,
      },
    };
  }

  function notice(index = 0, signatures: ReturnType<typeof fact>[] = []) {
    return buildGuestNotice(
      input,
      stored,
      { journalCount: 20, signatures },
      access(index),
    );
  }

  return { access, fact, input, notice, stored };
}

function setGrants(
  input: Fixture,
  decide: (assignmentId: string, documentId: string) => string | undefined,
) {
  input.assignment.grants = input.assignment.grants.flatMap((grant) => {
    const access = decide(grant.assignmentId, grant.documentId);
    return access ? [{ ...grant, access }] : [];
  });
  input.assignment.review.grants = input.assignment.grants.map((grant) => ({
    recipientId: grant.assignmentId,
    documentId: grant.documentId,
    documentVersionId: grant.documentVersionId,
    access: grant.access,
  }));
}

function display(result: ReturnType<typeof buildGuestNotice>) {
  if (!result.success) {
    throw new Error("Expected an eligible synthetic guest notice.");
  }
  return result.notice;
}

describe("buildGuestNotice", () => {
  it.each(["standard", "sealed"] as const)(
    "projects only the reviewed notice for each director in %s signing",
    (mode) => {
      const { notice } = setup(linkedFixture(mode));
      const result = display(notice());
      expect(result).toEqual({
        purpose: "signing",
        mode,
        expiresAt: expiry,
        accessNotice: logged,
        documents: [
          { label: "Document 1", access: "preview-and-download" },
          { label: "Document 2", access: "preview-and-download" },
        ],
        consent: {
          version: 1,
          affirmation: "I agree to sign these documents electronically.",
          confirmationNotice: "You will confirm your signature separately.",
        },
        privateEvidence: {
          disclosure: evidence,
          audience:
            "An authorized company administrator may receive private evidence through an audited export. Verified recipients may receive only the certificate evidence permitted for their assigned documents under the original share and current access.",
          retentionDays: 30,
          retentionRule:
            "The period starts when the evidence is captured or the certificate projection is completed. Applicable holds extend retention.",
        },
        ...(mode === "sealed"
          ? {
              sealedCustody: expect.stringContaining(
                "Only you and the designated administrator's assembler browser can open your private field submissions.",
              ),
            }
          : {}),
      });
      if ("sealedCustody" in result) {
        expect(result.sealedCustody).toContain(
          "The passphrase, decryption keys and decrypted documents stay in authorized browsers.",
        );
        expect(result.sealedCustody).toContain(
          "completed fields intended to be visible appear on the completed documents",
        );
      }
      expect(display(notice(1))).toEqual(result);
    },
  );

  it("orders overlapping grants with recipient-local labels", () => {
    const input = fixture("standard", "signing", 3);
    const { assignments, documents } = input.assignment;
    const download = "preview-and-download";
    setGrants(input, (assignmentId, documentId) => {
      if (assignmentId === assignments[0].assignmentId) {
        if (documentId === documents[0].documentId) return "preview-only";
        if (documentId === documents[2].documentId) return download;
      }
      if (assignmentId === assignments[1].assignmentId) {
        if (documentId === documents[1].documentId) return download;
        if (documentId === documents[2].documentId) return "preview-only";
      }
      return undefined;
    });
    documents.reverse();
    input.assignment.grants.reverse();
    input.assignment.review.grants.reverse();

    const { notice } = setup(input);
    expect(display(notice(0)).documents).toEqual([
      { label: "Document 1", access: "preview-only" },
      { label: "Document 2", access: "preview-and-download" },
    ]);
    expect(display(notice(1)).documents).toEqual([
      { label: "Document 1", access: "preview-and-download" },
      { label: "Document 2", access: "preview-only" },
    ]);
  });

  it.each(["standard", "sealed"] as const)(
    "requires the next committed serial stage in %s signing",
    (mode) => {
      const input = linkedFixture(mode);
      const { assignments, review } = input.assignment;
      review.plan.routing = {
        kind: "serial",
        recipientIds: [
          assignments[1].assignmentId,
          assignments[0].assignmentId,
        ],
      };
      assignments.forEach((recipient, index) => {
        recipient.routing = "serial";
        recipient.serialSlot = assignments.length - index;
      });
      const { fact, notice } = setup(input);
      const first = fact(1, 2, 4);
      const second = fact(0, 6, 8);
      expect(notice(0)).toEqual(unavailable);
      expect(notice(1).success).toBe(true);
      expect(notice(0, [second])).toEqual(unavailable);
      expect(notice(0, [first]).success).toBe(true);
      expect(notice(1, [first])).toEqual(unavailable);
      expect(notice(0, [first, second])).toEqual(unavailable);
      expect(notice(1, [first, second])).toEqual(unavailable);
    },
  );

  it("requires exact progress for outstanding parallel signers", () => {
    const { fact, notice } = setup(linkedFixture("standard"));
    expect(notice(0).success).toBe(true);
    expect(notice(1).success).toBe(true);
    for (const index of [0, 1]) {
      const signed = fact(index, 2, 4);
      expect(notice(index, [signed])).toEqual(unavailable);
      expect(notice(1 - index, [signed]).success).toBe(true);
      expect(notice(1 - index, [signed, fact(1 - index, 1, 6)])).toEqual(
        unavailable,
      );
      expect(notice(1 - index, [signed, signed])).toEqual(unavailable);
      const crossed = fact(1 - index, 1, 3);
      signed.consent.contactVersionId = crossed.consent.contactVersionId;
      expect(notice(1 - index, [signed])).toEqual(unavailable);
    }
  });

  it("shows only the exact preview grant for a secure-send viewer", () => {
    const input = fixture("standard", "secure-send");
    const { assignments, documents } = input.assignment;
    setGrants(input, (assignmentId, documentId) =>
      assignmentId === assignments[0].assignmentId
        ? "preview-and-download"
        : documentId === documents[1].documentId
          ? "preview-only"
          : undefined,
    );
    const { access, fact, notice, stored } = setup(input);
    const history = { journalCount: 0, signatures: [] };
    expect(display(notice(1))).toEqual({
      purpose: "secure-send",
      mode: "standard",
      expiresAt: expiry,
      accessNotice: logged,
      documents: [{ label: "Document 1", access: "preview-only" }],
    });
    expect(notice(1, [fact(0, 1, 2)])).toEqual(unavailable);
    const locked = access(1);
    locked.scope.purpose = "sign";
    expect(buildGuestNotice(input, stored, history, locked)).toEqual(
      unavailable,
    );
  });

  it("requires the exact reviewed policy versions", () => {
    const history = { journalCount: 0, signatures: [] };
    const { access, input, stored } = setup();
    for (const field of [
      "disclosureVersion",
      "accessLoggingVersion",
      "electronicConsentVersion",
      "privateEvidenceRetentionVersion",
    ] as const) {
      const substitute = {
        ...input,
        terms: { ...input.terms, [field]: 2 },
      };
      expect(buildGuestNotice(substitute, stored, history, access())).toEqual(
        unavailable,
      );
    }
    if (!input.retentionPolicy) {
      throw new Error("Expected signing retention in the synthetic review.");
    }

    const substitute = {
      ...input,
      terms: { ...input.terms, privateEvidenceRetentionVersion: 4 },
      retentionPolicy: {
        ...input.retentionPolicy,
        version: 4,
        retentionDays: 7,
      },
    };
    expect(buildGuestNotice(substitute, stored, history, access())).toEqual(
      unavailable,
    );
    const newStored = storedReview(substitute);
    const valid = buildGuestNotice(substitute, newStored, history, access());
    expect(display(valid)).toMatchObject({
      privateEvidence: { retentionDays: 7 },
    });
    for (const change of [
      { companyId: id(900) },
      { purpose: "secure-send" },
      { mode: "sealed" },
      { retentionDays: 8 },
    ]) {
      const crossed = {
        ...substitute,
        retentionPolicy: { ...substitute.retentionPolicy, ...change },
      };
      expect(buildGuestNotice(crossed, newStored, history, access())).toEqual(
        unavailable,
      );
    }
  });

  it("checks expiry and trusted time at full precision", () => {
    const { access, input, stored } = setup();
    const history = { journalCount: 0, signatures: [] };
    const almost = "2027-01-02T01:02:03.123455Z";
    const later = "2027-01-02T01:02:03.123457Z";
    const locked = access();
    function project(expiresAt: unknown, checkedAt: unknown) {
      return buildGuestNotice(input, stored, history, {
        ...locked,
        expiresAt,
        checkedAt,
      });
    }
    expect(display(project(expiry, almost)).expiresAt).toBe(expiry);
    const equivalent = expiry.replace("Z", "+00:00");
    expect(display(project(equivalent, almost)).expiresAt).toBe(expiry);
    expect(project(expiry, expiry)).toEqual(unavailable);
    expect(project(expiry, later)).toEqual(unavailable);
    expect(project(almost, instant)).toEqual(unavailable);
    expect(project(later, almost)).toEqual(unavailable);
    expect(project("2027-01-02T01:02:03.123Z", instant)).toEqual(unavailable);
    expect(project(expiry, Date.parse(almost))).toEqual(unavailable);
    expect(project(expiry, "2027-02-30T01:02:03.123455Z")).toEqual(unavailable);
  });

  it("rejects missing and crossed scope, review and history bindings", () => {
    const { access, fact, input, stored } = setup();
    const locked = access();
    const history = { journalCount: 3, signatures: [] };
    const other = setup(linkedFixture("standard"));
    expect(buildGuestNotice(input, undefined, history, locked)).toEqual(
      unavailable,
    );
    expect(buildGuestNotice(input, other.stored, history, locked)).toEqual(
      unavailable,
    );
    expect(buildGuestNotice(input, stored, undefined, locked)).toEqual(
      unavailable,
    );
    expect(
      buildGuestNotice(
        input,
        stored,
        { journalCount: 3, signatures: [other.fact(1, 1, 3)] },
        locked,
      ),
    ).toEqual(unavailable);

    for (const change of [
      { companyId: id(900) },
      { envelopeId: id(901) },
      { reviewRevisionId: id(902) },
      { assignmentId: id(903) },
      { purpose: "view" },
      { purpose: "final-confirmation", attemptId: id(904) },
      { attemptId: id(904) },
      { attemptId: undefined },
      { reviewRevisionId: undefined },
    ]) {
      expect(
        buildGuestNotice(input, stored, history, {
          ...locked,
          scope: { ...locked.scope, ...change },
        }),
      ).toEqual(unavailable);
    }
    expect(
      buildGuestNotice(
        input,
        stored,
        { journalCount: 2, signatures: [fact(1, 1, 3)] },
        locked,
      ),
    ).toEqual(unavailable);
  });

  it("rejects malformed inputs, accessors and proxies", () => {
    const { access, input, stored } = setup();
    const history = { journalCount: 0, signatures: [] };
    const locked = access();
    const read = vi.fn(() => locked.scope);
    const accessor = Object.defineProperty({ ...locked }, "scope", {
      get: read,
    });
    const traps = { ownKeys: vi.fn(() => []) };
    const proxy = new Proxy(locked.scope, traps);
    for (const malformed of [
      undefined,
      null,
      [locked],
      { scope: locked.scope },
      { ...locked, extra: true },
      { ...locked, scope: { ...locked.scope, extra: true } },
      { ...locked, scope: proxy },
      accessor,
    ]) {
      const result = buildGuestNotice(input, stored, history, malformed);
      expect(result).toEqual(unavailable);
      expect(Object.isFrozen(result)).toBe(true);
    }
    expect(read).not.toHaveBeenCalled();
    expect(traps.ownKeys).not.toHaveBeenCalled();
  });

  it("returns a detached display frozen through its nested records", () => {
    const { access, fact, input, stored } = setup(linkedFixture("sealed"));
    const signature = fact(1, 1, 2);
    const locked = access();
    const history = { journalCount: 2, signatures: [signature] };
    const result = buildGuestNotice(input, stored, history, locked);
    const notice = display(result);
    const before = JSON.stringify(notice);

    locked.scope.assignmentId = id(900);
    locked.expiresAt = instant;
    stored.reviewCommitment.fill(0);
    input.assignment.review.grants[0].access = "preview-only";
    input.artifacts[0].frame.fill(0);
    signature.signature.assignmentId = id(901);

    expect(JSON.stringify(notice)).toBe(before);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(notice)).toBe(true);
    expect(Object.isFrozen(notice.documents)).toBe(true);
    expect(notice.documents.every(Object.isFrozen)).toBe(true);
    if (notice.purpose !== "signing") {
      throw new Error("Expected signing notice.");
    }
    expect(Object.isFrozen(notice.consent)).toBe(true);
    expect(Object.isFrozen(notice.privateEvidence)).toBe(true);
    expect(buildGuestNotice(input, stored, history, locked)).toEqual(
      unavailable,
    );
  });
});
