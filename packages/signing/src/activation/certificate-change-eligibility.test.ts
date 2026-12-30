// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";
import { advanceReceiptAncestry } from "./certificate-change-ancestry.ts";
import {
  certificateChangeCommitment,
  type CertificateChangeReceipt,
  type CertificateCheckpoint,
} from "./certificate-change-evidence.ts";
import {
  preflightCertificateChange,
  proposeCertificateChange,
} from "./certificate-change-eligibility.ts";
import { coherentCheckpoint } from "./certificate-change-history.ts";
import {
  alternateQualification,
  end,
  first,
  fixture,
  genesis,
  issuer,
  makeQualification,
  material,
  now,
  pairPolicy,
  paired,
  pin,
  previousPin,
  qualification,
  reactivate,
  replace,
  requireFixture,
  retire,
  revoke,
  sample,
  scope,
  second,
  service,
  setup,
  start,
  supervisorEpoch,
  verified,
} from "./certificate-change-test-fixtures.ts";
import { otherSha256 } from "./qualification-report-test-fixtures.ts";

function proposal({ record, evidence, staged }: ReturnType<typeof fixture>) {
  const result = proposeCertificateChange(record, evidence, staged);
  if (result?.kind !== "proposal") {
    throw new Error("Expected an inert proposal.");
  }
  return result;
}

function denied(result: unknown) {
  expect(result === null).toBe(true);
}

function preflightAllowed({ record, evidence }: ReturnType<typeof fixture>) {
  expect(preflightCertificateChange(record, evidence)?.kind).toBe("preflight");
}

function preflightDenied({ record, evidence }: ReturnType<typeof fixture>) {
  denied(preflightCertificateChange(record, evidence));
}

function receiptFor(
  input: ReturnType<typeof fixture>,
  change: ReturnType<typeof proposal>,
): CertificateChangeReceipt {
  return {
    operationId: change.operationId,
    decisionSha256: input.decisionSha256,
    transitionSha256: change.successor.recordSha256,
    bindingSha256: change.bindingSha256,
    requalificationSha256: change.requalificationSha256,
    predecessor: change.predecessor,
    successor: change.successor,
    historical: change.historical,
  };
}

function historyLink(
  input: ReturnType<typeof fixture>,
  change: ReturnType<typeof proposal>,
) {
  return {
    decision: input.record.decision,
    receipt: receiptFor(input, change),
  };
}

function replayEvidence(
  tip: CertificateCheckpoint,
  receipt: CertificateChangeReceipt,
) {
  return {
    primary: tip,
    checkpoint: tip,
    journal: { phase: "idle" },
    candidate: null,
    target: null,
    clock: null,
    liveTransition: null,
    incident: null,
    priorOperation: {
      state: "committed",
      primaryReceipt: receipt,
      independentReceiptSha256: certificateChangeCommitment("receipt", receipt),
      checkpointSha256: certificateChangeCommitment("checkpoint", tip),
    },
  };
}

function rehashTransition(change: ReturnType<typeof proposal>) {
  const { kind, successor, ...transition } = change;
  const successorState = {
    scope: successor.scope,
    generation: successor.generation,
    active: successor.active,
    lastDeactivation: successor.lastDeactivation,
    lastRevocation: successor.lastRevocation,
  };
  return {
    kind,
    ...transition,
    successor: {
      ...successorState,
      recordSha256: certificateChangeCommitment("history", {
        ...transition,
        successor: successorState,
      }),
    },
  };
}

describe("scoped certificate changes", () => {
  it("requires staged requalification after setup preflight", () => {
    const input = fixture(setup, genesis);
    const before = structuredClone(input.evidence);
    const checked = preflightCertificateChange(input.record, input.evidence);
    expect(checked?.kind).toBe("preflight");
    denied(proposeCertificateChange(input.record, input.evidence));
    const change = proposal(input);
    const { report, ...staged } = requireFixture(input.staged);
    const { qualifiedAtMs } = report;
    const digest = report.ownerCandidate.qualificationReportSha256;
    expect(qualifiedAtMs).not.toBe(qualification.retained.qualifiedAtMs);
    expect(digest).not.toBe(staged.material.qualificationReportSha256);
    expect(change.requalificationSha256).toBe(
      certificateChangeCommitment("staged-qualification", {
        ...staged,
        freshQualifiedAtMs: qualifiedAtMs,
        freshQualificationReportSha256: digest,
      }),
    );
    expect(change.predecessor.generation).toBe("0");
    expect(change.successor.generation).toBe("1");
    expect(change.successor.active?.version).toBe("1");
    expect(change.successor.active?.leafPinSha256).toBe(pin);
    expect(change.historical).toBeNull();
    expect(input.evidence).toEqual(before);
    expect(Object.isFrozen(change.successor.active)).toBe(true);
    expect(Object.keys(change).sort()).toEqual([
      "bindingSha256",
      "decisionSha256",
      "historical",
      "kind",
      "operation",
      "operationId",
      "predecessor",
      "requalificationSha256",
      "selected",
      "successor",
    ]);
    denied(preflightCertificateChange({ ...input.record }, input.evidence));
  });

  it("replaces the active selection and retains retirement", () => {
    const change = proposal(fixture(replace, first));
    expect(change.successor.active?.version).toBe("2");
    expect(change.historical).toEqual({ ...first.active, status: "retired" });
    preflightDenied(fixture(replace, change.successor));
  });

  it("retires the active target and permits later reactivation", () => {
    const retired = proposal(fixture(retire, first));
    expect(retired.successor.active).toBeNull();
    expect(retired.historical?.status).toBe("retired");
    const selected = proposal(fixture(reactivate, retired.successor));
    expect(selected.successor.active?.version).toBe("3");
    expect(selected.successor.lastDeactivation).toEqual({
      generation: "2",
      certificateVersion: "1",
      cause: "retirement",
    });
    preflightDenied(fixture(reactivate, first));
  });

  it("requires the matching incident evidence after revocation", () => {
    const latched = fixture(revoke, first);
    const incident = requireFixture(latched.evidence.incident);
    incident.latchedDecisionSha256 = "0".repeat(64);
    preflightDenied(latched);
    incident.latchedDecisionSha256 = latched.decisionSha256;
    const revoked = proposal(latched);
    expect(revoked.successor.active).toBeNull();
    expect(revoked.historical?.status).toBe("revoked");
    expect(revoked.successor.lastDeactivation?.cause).toBe("revocation");
    const resume = fixture(reactivate, revoked.successor);
    const resolution = requireFixture(resume.evidence.incident);
    resolution.resolvedRevocationGeneration = null;
    preflightDenied(resume);
    resolution.resolvedRevocationGeneration = "2";
    expect(proposal(resume).successor.active?.version).toBe("3");
  });

  it("rejects unreachable selection and revocation markers", () => {
    const retired = proposal(fixture(retire, first)).successor;
    const revokedFirst = proposal(fixture(revoke, first)).successor;
    const marker = requireFixture(revokedFirst.lastRevocation);
    const missingRevocation = { ...retired, generation: "3" };
    preflightDenied(fixture(reactivate, missingRevocation));
    preflightDenied(
      fixture(reactivate, {
        ...missingRevocation,
        lastRevocation: marker,
      }),
    );
    preflightDenied(
      fixture(replace, {
        ...first,
        generation: "2",
        lastRevocation: marker,
      }),
    );

    preflightDenied(
      fixture(reactivate, {
        ...revokedFirst,
        generation: "3",
        lastRevocation: { ...marker, generation: "3" },
      }),
    );
    const impossibleReactivation: CertificateCheckpoint = {
      ...revokedFirst,
      generation: "4",
      active: {
        ...requireFixture(first.active),
        version: "4",
        leafPinSha256: pin,
        keyIdentitySha256: material.keyIdentitySha256,
      },
      lastRevocation: { ...marker, generation: "3" },
    };
    const retireCurrent = {
      ...retire,
      targetVersion: "4",
      targetLeafPinSha256: pin,
    };
    preflightDenied(fixture(retireCurrent, impossibleReactivation));

    const replacement = proposal(fixture(replace, first)).successor;
    const retiredReplacement = proposal(
      fixture(
        { ...retire, targetVersion: "2", targetLeafPinSha256: pin },
        replacement,
      ),
    ).successor;
    const revokedEarlier = proposal(fixture(revoke, retiredReplacement));
    expect(revokedEarlier.successor.active).toBeNull();
    expect(revokedEarlier.successor.lastRevocation?.generation).toBe("4");
    const resume = fixture(
      { ...reactivate, ...alternateQualification.retained.ownerCandidate },
      revokedEarlier.successor,
      alternateQualification,
    );
    preflightAllowed(resume);
    const resolution = requireFixture(resume.evidence.incident);
    resolution.resolvedRevocationGeneration = null;
    preflightDenied(resume);
  });

  it("rejects already revoked targets and active identity collisions", () => {
    const revoked = proposal(fixture(revoke, first)).successor;
    preflightDenied(fixture(revoke, revoked));

    const replacement = proposal(fixture(replace, first)).successor;
    for (const identity of [
      { leafPinSha256: pin },
      { keyIdentitySha256: material.keyIdentitySha256 },
    ]) {
      const targetLeafPinSha256 = identity.leafPinSha256 ?? previousPin;
      const input = fixture({ ...revoke, targetLeafPinSha256 }, replacement);
      const targetEvidence = requireFixture(input.evidence.target);
      Object.assign(targetEvidence.certificate, identity);
      targetEvidence.independentTargetSha256 = certificateChangeCommitment(
        "historical-target",
        {
          scope,
          predecessorSha256: input.checkpointSha256,
          certificate: targetEvidence.certificate,
        },
      );
      preflightDenied(input);
    }

    for (const identity of [
      { leafPinSha256: pin },
      { keyIdentitySha256: material.keyIdentitySha256 },
    ]) {
      const active = { ...requireFixture(first.active), ...identity };
      preflightDenied(fixture(replace, { ...first, active }));
    }
  });

  it("retains the exact inactive revocation target through replacement", () => {
    const replacement = proposal(fixture(replace, first)).successor;
    const revoked = proposal(fixture(revoke, replacement)).successor;
    const third = proposal(
      fixture(
        {
          ...replace,
          ...alternateQualification.retained.ownerCandidate,
          replacedVersion: "2",
        },
        revoked,
        alternateQualification,
      ),
    ).successor;
    expect(third.lastRevocation).toEqual(revoked.lastRevocation);

    preflightDenied(fixture(revoke, third));
    const distinct = fixture(
      { ...revoke, targetVersion: "2", targetLeafPinSha256: pin },
      third,
    );
    const target = requireFixture(distinct.evidence.target);
    target.certificate.leafPinSha256 = pin;
    target.certificate.keyIdentitySha256 = material.keyIdentitySha256;
    target.independentTargetSha256 = certificateChangeCommitment(
      "historical-target",
      {
        scope,
        predecessorSha256: distinct.checkpointSha256,
        certificate: target.certificate,
      },
    );
    const next = proposal(distinct).successor;
    expect(next.lastRevocation?.generation).toBe("5");
    expect(next.lastRevocation?.certificate.version).toBe("2");
  });

  it("revokes an inactive target while retaining selection", () => {
    const replaced = proposal(fixture(replace, first));
    const input = fixture(revoke, replaced.successor);
    const revoked = proposal(input);
    expect(revoked.successor.generation).toBe("3");
    expect(revoked.successor.active).toEqual(replaced.successor.active);
    expect(revoked.historical).toEqual({ ...first.active, status: "revoked" });
    const targetEvidence = requireFixture(input.evidence.target);
    const { certificate } = targetEvidence;
    certificate.status = "revoked";
    preflightDenied(input);
    targetEvidence.independentTargetSha256 = certificateChangeCommitment(
      "historical-target",
      { scope, predecessorSha256: input.checkpointSha256, certificate },
    );
    preflightDenied(input);
    certificate.status = "retired";
    certificate.leafPinSha256 = pin;
    targetEvidence.independentTargetSha256 = certificateChangeCommitment(
      "historical-target",
      { scope, predecessorSha256: input.checkpointSha256, certificate },
    );
    preflightDenied(input);
    preflightDenied(fixture(retire, replaced.successor));
  });
});

describe("certificate change evidence", () => {
  it("returns the authenticated receipt for a historical replay", () => {
    const pending = fixture(setup, genesis);
    const committed = proposal(pending);
    const retiring = fixture(
      { ...retire, targetLeafPinSha256: pin },
      committed.successor,
    );
    const retired = proposal(retiring);
    const receipt = receiptFor(pending, committed);
    const evidence = replayEvidence(retired.successor, receipt);
    const links = [historyLink(retiring, retired)];
    const ancestry = requireFixture(
      advanceReceiptAncestry(committed.successor, links),
    );
    denied(preflightCertificateChange(pending.record, evidence));
    expect(
      proposeCertificateChange(pending.record, evidence, undefined, ancestry),
    ).toEqual({ kind: "receipt", receipt });
    const conflict = verified(
      {
        ...setup,
        operationId: receipt.operationId,
        bundleSha256: "0".repeat(64),
      },
      genesis,
    );
    denied(preflightCertificateChange(conflict, evidence, ancestry));
    evidence.priorOperation.checkpointSha256 = pending.checkpointSha256;
    denied(preflightCertificateChange(pending.record, evidence, ancestry));
    evidence.priorOperation.checkpointSha256 = certificateChangeCommitment(
      "checkpoint",
      retired.successor,
    );
    evidence.priorOperation.independentReceiptSha256 = "0".repeat(64);
    denied(preflightCertificateChange(pending.record, evidence, ancestry));
  });

  it("denies replay across a different history with reachable endpoints", () => {
    const retiringFirst = fixture(retire, first);
    const retirement = proposal(retiringFirst);

    const replacement = proposal(fixture(replace, first));
    const replacingSecond = fixture(
      {
        ...replace,
        ...alternateQualification.retained.ownerCandidate,
        replacedVersion: "2",
      },
      replacement.successor,
      alternateQualification,
    );
    const third = proposal(replacingSecond);
    const retiringThird = fixture(
      {
        ...retire,
        targetVersion: "3",
        targetLeafPinSha256: alternateQualification.material.leafPinSha256,
      },
      third.successor,
    );
    const fourth = proposal(retiringThird);
    const revokingSecond = fixture(
      { ...revoke, targetVersion: "2", targetLeafPinSha256: pin },
      fourth.successor,
    );
    const target = requireFixture(revokingSecond.evidence.target);
    target.certificate.keyIdentitySha256 = material.keyIdentitySha256;
    target.certificate.leafPinSha256 = pin;
    target.independentTargetSha256 = certificateChangeCommitment(
      "historical-target",
      {
        scope,
        predecessorSha256: revokingSecond.checkpointSha256,
        certificate: target.certificate,
      },
    );
    const fifth = proposal(revokingSecond);

    const evidence = replayEvidence(
      fifth.successor,
      receiptFor(retiringFirst, retirement),
    );
    const links = [
      historyLink(replacingSecond, third),
      historyLink(retiringThird, fourth),
      historyLink(revokingSecond, fifth),
    ];
    const otherAncestry = requireFixture(
      advanceReceiptAncestry(replacement.successor, links),
    );
    denied(advanceReceiptAncestry(retirement.successor, links));
    denied(preflightCertificateChange(retiringFirst.record, evidence));
    denied(
      preflightCertificateChange(retiringFirst.record, evidence, otherAncestry),
    );
  });

  it("binds the original bundle and report approval to history", () => {
    const input = fixture(setup, genesis);
    const committed = proposal(input);
    const receipt = receiptFor(input, committed);
    expect(committed.decisionSha256).toBe(receipt.decisionSha256);

    for (const changed of [
      { bundleSha256: "0".repeat(64) },
      { qualificationReportSha256: "0".repeat(64) },
    ]) {
      const conflicting = fixture(
        { ...setup, operationId: receipt.operationId, ...changed },
        genesis,
      );
      const changedReceipt = {
        ...receipt,
        decisionSha256: conflicting.decisionSha256,
      };
      denied(
        preflightCertificateChange(
          conflicting.record,
          replayEvidence(committed.successor, changedReceipt),
        ),
      );
    }
  });

  it("checks long receipt ancestry in fixed-size batches", () => {
    const input = fixture(setup, genesis);
    const initial = proposal(input);
    const receipt = receiptFor(input, initial);
    let tip = initial.successor;
    const links: ReturnType<typeof historyLink>[] = [];
    for (let i = 0; i < 10; i++) {
      let next: ReturnType<typeof fixture>;
      if (tip.active) {
        next = fixture(
          {
            ...retire,
            targetVersion: tip.active.version,
            targetLeafPinSha256: tip.active.leafPinSha256,
          },
          tip,
        );
      } else {
        const reports = makeQualification();
        next = fixture(
          { ...reactivate, ...reports.retained.ownerCandidate },
          tip,
          reports,
        );
      }
      const change = proposal(next);
      links.push(historyLink(next, change));
      tip = change.successor;
    }

    const evidence = replayEvidence(tip, receipt);
    const firstBatch = links.slice(0, 8);
    const lastBatch = links.slice(8);
    denied(advanceReceiptAncestry(initial.successor, []));
    denied(advanceReceiptAncestry(initial.successor, links));
    denied(advanceReceiptAncestry(initial.successor, links.slice(1, 8)));
    const continuation = requireFixture(
      advanceReceiptAncestry(initial.successor, firstBatch),
    );
    denied(preflightCertificateChange(input.record, evidence, continuation));
    denied(advanceReceiptAncestry({ ...continuation }, lastBatch));
    denied(advanceReceiptAncestry(continuation, [...lastBatch].reverse()));
    const corrupted = structuredClone(lastBatch);
    const last = requireFixture(corrupted.at(-1));
    last.receipt.transitionSha256 = "0".repeat(64);
    last.receipt.successor.recordSha256 = last.receipt.transitionSha256;
    denied(advanceReceiptAncestry(continuation, corrupted));
    const complete = requireFixture(
      advanceReceiptAncestry(continuation, lastBatch),
    );
    denied(preflightCertificateChange(input.record, evidence, { ...complete }));
    denied(
      preflightCertificateChange(
        input.record,
        replayEvidence({ ...tip, recordSha256: "0".repeat(64) }, receipt),
        complete,
      ),
    );
    const replay = preflightCertificateChange(input.record, evidence, complete);
    expect(replay).toEqual({
      kind: "receipt",
      receipt,
    });
  }, 30_000);

  it("validates replayed transitions against the exact signed operation", () => {
    const initial = fixture(setup, genesis);
    const committed = proposal(initial);
    const retired = fixture(
      { ...retire, targetLeafPinSha256: pin },
      committed.successor,
    );
    const retirement = proposal(retired);
    const resumed = fixture(
      { ...reactivate, ...alternateQualification.retained.ownerCandidate },
      retirement.successor,
      alternateQualification,
    );
    const replaced = fixture(replace, first);
    const replacement = proposal(replaced);
    const inactiveRevocation = fixture(revoke, replacement.successor);

    const changes = [initial, retired, resumed, replaced, inactiveRevocation];
    for (const input of changes) {
      const change = proposal(input);
      expect(
        preflightCertificateChange(
          input.record,
          replayEvidence(change.successor, receiptFor(input, change)),
        )?.kind,
      ).toBe("receipt");
    }

    const wrongLeaf = requireFixture(committed.selected);
    const selected = { ...wrongLeaf, leafPinSha256: previousPin };
    const forgedSetup = rehashTransition({
      ...committed,
      selected,
      successor: { ...committed.successor, active: selected },
    });
    denied(
      preflightCertificateChange(
        initial.record,
        replayEvidence(forgedSetup.successor, receiptFor(initial, forgedSetup)),
      ),
    );

    const forgedRevocation = proposal(inactiveRevocation);
    const historical = requireFixture(forgedRevocation.historical);
    const wrongTarget = rehashTransition({
      ...forgedRevocation,
      historical: { ...historical, leafPinSha256: pin },
    });
    denied(
      preflightCertificateChange(
        inactiveRevocation.record,
        replayEvidence(
          wrongTarget.successor,
          receiptFor(inactiveRevocation, wrongTarget),
        ),
      ),
    );
    const wrongStatus = rehashTransition({
      ...retirement,
      historical: {
        ...requireFixture(retirement.historical),
        status: "revoked",
      },
    });
    denied(
      preflightCertificateChange(
        retired.record,
        replayEvidence(wrongStatus.successor, receiptFor(retired, wrongStatus)),
      ),
    );
  });

  it("denies a historical target already consumed by the preceding history", () => {
    const predecessor: CertificateCheckpoint = {
      ...genesis,
      generation: "6",
      lastDeactivation: {
        generation: "5",
        certificateVersion: "3",
        cause: "retirement",
      },
      lastRevocation: {
        generation: "6",
        certificate: {
          version: "2",
          leafPinSha256: pin,
          keyIdentitySha256: material.keyIdentitySha256,
        },
      },
    };
    const duplicate = fixture(revoke, predecessor);
    preflightDenied(duplicate);

    const thirdPin = "4".repeat(64);
    const valid = fixture(
      { ...revoke, targetVersion: "3", targetLeafPinSha256: thirdPin },
      predecessor,
    );
    const validTarget = requireFixture(valid.evidence.target);
    validTarget.certificate.leafPinSha256 = thirdPin;
    validTarget.certificate.keyIdentitySha256 = "5".repeat(64);
    validTarget.independentTargetSha256 = certificateChangeCommitment(
      "historical-target",
      {
        scope,
        predecessorSha256: valid.checkpointSha256,
        certificate: validTarget.certificate,
      },
    );
    const committed = proposal(valid);
    const formerTarget = requireFixture(duplicate.evidence.target).certificate;
    const certificate = {
      version: formerTarget.version,
      leafPinSha256: formerTarget.leafPinSha256,
      keyIdentitySha256: formerTarget.keyIdentitySha256,
    };
    const forged = rehashTransition({
      ...committed,
      operationId: duplicate.record.decision.operationId,
      decisionSha256: duplicate.decisionSha256,
      historical: { ...certificate, status: "revoked" },
      successor: {
        ...committed.successor,
        lastRevocation: { generation: "7", certificate },
      },
    });
    expect(coherentCheckpoint(forged.successor)).toBe(true);
    const evidence = replayEvidence(
      forged.successor,
      receiptFor(duplicate, forged),
    );
    denied(preflightCertificateChange(duplicate.record, evidence));
  });

  it("denies a retry when the independent commit is still armed", () => {
    const input = fixture(setup, genesis);
    const record = proposal(input);
    const restored = {
      ...input.evidence,
      journal: {
        phase: "commit-armed",
        bindingSha256: record.bindingSha256,
      },
    };
    denied(preflightCertificateChange(input.record, restored));
    denied(proposeCertificateChange(input.record, restored, input.staged));
    input.evidence.checkpoint = record.successor;
    preflightDenied(input);
  });

  it("rejects stale, crossed and uncertain checkpoint evidence", () => {
    const stale = fixture(
      { ...replace, expectedGeneration: "2", nextGeneration: "3" },
      first,
    );
    preflightDenied(stale);
    const crossed = fixture(setup, genesis);
    crossed.evidence.primary.scope.companyId =
      "80000000-0000-0000-0000-000000000008";
    preflightDenied(crossed);
    const uncertain = fixture(setup, genesis);
    denied(
      preflightCertificateChange(uncertain.record, {
        ...uncertain.evidence,
        checkpoint: null,
      }),
    );
  });

  it("rejects permanent keys, missing reservations and changed custody", () => {
    const input = fixture(setup, genesis);
    const candidate = requireFixture(input.evidence.candidate);
    candidate.registration.primary = "assigned";
    preflightDenied(input);
    candidate.registration.primary = "unassigned";
    candidate.registration.independent = "assigned";
    preflightDenied(input);
    candidate.registration.independent = "unassigned";
    candidate.staged.secretVersion = supervisorEpoch;
    preflightDenied(input);
    candidate.staged.secretVersion = "70000000-0000-0000-0000-000000000007";
    const journal = input.evidence.journal;
    if (journal.phase !== "pending") {
      throw new Error("Expected pending fixture.");
    }
    const reservation = requireFixture(journal.reservation);
    reservation.keyIdentitySha256 = "0".repeat(64);
    preflightDenied(input);
    journal.reservation = null;
    preflightDenied(input);
  });

  it("matches the material before and after requalification", () => {
    const commitmentFields = [
      "bundleSha256",
      "leafPinSha256",
      "keyIdentitySha256",
      "certificateSetSha256",
      "qualificationReportSha256",
      "runtimeSha256",
      "policySha256",
    ] as const;
    for (const key of commitmentFields) {
      const input = fixture(setup, genesis);
      const candidate = requireFixture(input.evidence.candidate);
      const staged = requireFixture(input.staged);
      candidate.staged.material[key] = "0".repeat(64);
      preflightDenied(input);
      candidate.staged.material[key] = material[key];
      staged.material[key] = "0".repeat(64);
      denied(proposeCertificateChange(input.record, input.evidence, staged));
    }
    const input = fixture(setup, genesis);
    const staged = requireFixture(input.staged);
    staged.bindingSha256 = "0".repeat(64);
    denied(proposeCertificateChange(input.record, input.evidence, staged));
  });

  it("requires the exact checked retained report and independent staging facts", () => {
    const input = fixture(setup, genesis);
    const { record, evidence } = input;
    const candidate = requireFixture(evidence.candidate);
    const { approved, staged } = candidate;
    const report = approved.report;

    for (const substitute of [
      null,
      { ...report },
      alternateQualification.retained,
      qualification.fresh,
    ]) {
      denied(
        preflightCertificateChange(record, {
          ...evidence,
          candidate: {
            ...candidate,
            approved: { ...approved, report: substitute },
          },
        }),
      );
    }
    approved.qualifiedAtMs += 1_000n;
    preflightDenied(input);
    approved.qualifiedAtMs = report.qualifiedAtMs;

    staged.measuredBundleSha256 = otherSha256;
    preflightDenied(input);
    staged.measuredBundleSha256 = material.bundleSha256;
    staged.material.windows[1].notBeforeSeconds += 1n;
    preflightDenied(input);
    staged.material.windows = structuredClone(material.windows);
    preflightAllowed(input);
  });

  it("checks a separate fresh report for the same bundle, path and capacity", () => {
    const { record, evidence, staged: input } = fixture(setup, genesis);
    const staged = requireFixture(input);
    const time = staged.report.qualifiedAtMs;
    for (const report of [
      { ...staged.report },
      qualification.retained,
      alternateQualification.fresh,
      qualification.checkedAt(time, { bundle: otherSha256 }),
      qualification.checkedAt(time, {
        certificates: [qualification.selfSigned],
      }),
      qualification.checkedAt(time, {
        capacity: staged.report.cmsDerUpperBound + 1,
      }),
      qualification.checkedAt(time - 1_000n),
    ]) {
      denied(proposeCertificateChange(record, evidence, { ...staged, report }));
    }
  });

  it("requires independently scoped revocation evidence at both gates", () => {
    const input = fixture(setup, genesis);
    const candidate = requireFixture(input.evidence.candidate);
    const { revocation } = candidate;
    for (const substitute of [
      null,
      { ...revocation, status: "unknown" },
      { ...revocation, status: "revoked" },
      { ...revocation, certificateSetSha256: otherSha256 },
      { ...revocation, scope: { ...scope, companyId: scope.deploymentId } },
    ]) {
      const evidence = {
        ...input.evidence,
        candidate: { ...candidate, revocation: substitute },
      };
      denied(preflightCertificateChange(input.record, evidence));
      denied(proposeCertificateChange(input.record, evidence, input.staged));
    }
  });

  it("rejects a stale issuer result after the live transition is rebound", () => {
    const input = fixture(replace, first);
    const { record, evidence, staged } = input;
    const candidate = requireFixture(evidence.candidate);
    const live = requireFixture(evidence.liveTransition);
    const journal = evidence.journal;
    if (journal.phase !== "pending") {
      throw new Error("Expected pending fixture.");
    }
    const reservation = requireFixture(journal.reservation);
    live.supervisorEpoch = "80000000-0000-0000-0000-000000000008";
    const { bundleVersion, secretVersion } = candidate.staged;
    const bindingSha256 = certificateChangeCommitment("transition-binding", {
      ...live,
      operationId: record.decision.operationId,
      decisionSha256: input.decisionSha256,
      predecessorSha256: input.checkpointSha256,
      nextGeneration: record.decision.nextGeneration,
      candidate: {
        materialSha256: certificateChangeCommitment("material", material),
        keyIdentitySha256: material.keyIdentitySha256,
        bundleVersion,
        secretVersion,
      },
    });
    preflightDenied(input);
    journal.bindingSha256 = bindingSha256;
    reservation.bindingSha256 = bindingSha256;
    preflightAllowed(input);
    denied(proposeCertificateChange(record, evidence, staged));
  });

  it("uses the native second of the issuer capture across a second boundary", () => {
    const input = fixture(setup, genesis);
    const { record, evidence } = input;
    const staged = requireFixture(input.staged);
    const clock = requireFixture(evidence.clock);
    const nextReport = qualification.checkedAt(now / 1_000_000n);

    staged.clocks = paired(now - 11n, 0n);
    clock.evidence = paired(now + 989n);
    expect(proposal(input).kind).toBe("proposal");
    denied(
      proposeCertificateChange(record, evidence, {
        ...staged,
        report: nextReport,
      }),
    );

    staged.clocks = paired(now - 10n, 0n);
    clock.evidence = paired(now + 990n);
    denied(proposeCertificateChange(record, evidence, staged));
    staged.report = nextReport;
    expect(proposal(input).kind).toBe("proposal");

    requireFixture(evidence.candidate).policy.maxQualificationAgeNs = 1_010n;
    denied(proposeCertificateChange(record, evidence, staged));
  });

  it("enforces decision and certificate windows and result age", () => {
    const input = fixture(setup, genesis);
    const clock = requireFixture(input.evidence.clock);
    clock.evidence = paired(start);
    preflightAllowed(input);
    clock.evidence = paired(start - 1n);
    preflightDenied(input);
    clock.evidence = paired(end - 21n);
    preflightAllowed(input);
    clock.evidence = paired(end - 20n);
    preflightDenied(input);
    clock.evidence = paired(now);
    const staged = requireFixture(input.staged);
    clock.evidence = paired(now, second);
    staged.clocks = paired(now - second, 0n);
    denied(proposeCertificateChange(input.record, input.evidence, staged));

    const intermediateExpiry = material.windows[1].notAfterSeconds * second;
    const shortChain = fixture(
      {
        ...setup,
        decidedAtMs: ((intermediateExpiry - second) / 1_000_000n).toString(),
        notBeforeMs: ((intermediateExpiry - second) / 1_000_000n).toString(),
        notAfterMs: ((intermediateExpiry + second) / 1_000_000n).toString(),
      },
      genesis,
    );
    const shortClock = requireFixture(shortChain.evidence.clock);
    shortClock.evidence = paired(intermediateExpiry - 21n);
    preflightAllowed(shortChain);
    shortClock.evidence = paired(intermediateExpiry - 20n);
    preflightDenied(shortChain);

    const retiring = fixture(retire, first);
    requireFixture(retiring.evidence.clock).evidence = sample(service, end);
    preflightDenied(retiring);
  });

  it("compares local and observer progression across exchanges", () => {
    const input = fixture(setup, genesis);
    expect(proposal(input).successor.generation).toBe("1");
    const clock = requireFixture(input.evidence.clock);
    const staged = requireFixture(input.staged);

    for (const reading of [
      paired(now, 0n),
      paired(now, 500n, 1_000n, 1_000n),
      paired(now, 1_000n, 0n, 1_000n),
      paired(now, 1_000n, 1_000n, 0n),
    ]) {
      clock.evidence = reading;
      preflightAllowed(input);
      denied(proposeCertificateChange(input.record, input.evidence, staged));
    }

    clock.evidence = paired(now, 1_000n, 999n, 1_001n);
    clock.policy = {
      ...pairPolicy,
      service: { ...service, maxDriftPpb: 1_000_000n, maxUncertaintyNs: 20n },
      issuer: { ...issuer, maxDriftPpb: 1_000_000n, maxUncertaintyNs: 20n },
    };
    expect(proposal(input).successor.generation).toBe("1");
  });

  it("keeps report and private fixture input out of diagnostics and proposals", () => {
    const input = fixture(setup, genesis);
    const staged = requireFixture(input.staged);
    const marker = "synthetic-private-input";
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      denied(
        proposeCertificateChange(input.record, input.evidence, {
          ...staged,
          report: { ...staged.report, privateInput: marker },
        }),
      );
      const result = JSON.stringify(proposal(input));
      for (const value of [
        marker,
        "report",
        "windows",
        material.bundleSha256,
        material.qualificationReportSha256,
        staged.report.ownerCandidate.qualificationReportSha256,
      ]) {
        expect(result.includes(value)).toBe(false);
      }
      expect(output).not.toHaveBeenCalled();
      expect(warnings).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    } finally {
      output.mockRestore();
      warnings.mockRestore();
      errors.mockRestore();
    }
  });

  it("rejects executable evidence fields without reading them", () => {
    const input = fixture(setup, genesis);
    let touched = false;
    const evidence = {
      ...input.evidence,
      get candidate() {
        touched = true;
        throw new Error("synthetic credential marker");
      },
    };
    denied(preflightCertificateChange(input.record, evidence));
    expect(touched).toBe(false);
  });
});
