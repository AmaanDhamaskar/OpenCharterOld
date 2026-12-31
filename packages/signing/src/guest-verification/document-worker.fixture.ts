// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { isDeepStrictEqual as same } from "node:util";
import {
  origin,
  sessionCommandFixture,
} from "../guest-browser/session-command.fixture.ts";
import { readGuestNotice } from "../guest-notice.ts";
import {
  digest,
  fixture,
  id,
  instant,
  storedReview,
  type Fixture,
} from "../review-commitment.fixture.ts";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "../signing-events.ts";
import type {
  DocumentArtifact,
  DocumentArtifactAdapter,
  DocumentConfiguration,
  DocumentDatabase,
  DocumentSelector,
  PreparedDocument,
  ReleasedDocument,
} from "./document-contracts.ts";
import { loadGuestDocumentWorker } from "./document-worker.ts";

type Fault =
  | "proof"
  | "disclosure"
  | "review"
  | "locked scope"
  | "prepared artifacts"
  | "preparation commit"
  | "preparation audit"
  | "artifact scope"
  | "output kind"
  | "output digest"
  | "output framing"
  | "overflow"
  | "underflow"
  | "fresh proof"
  | "fresh authority"
  | "fresh journal"
  | "release journal"
  | "release commit"
  | "release audit"
  | "stale postcommit"
  | "expiry"
  | "duplicate finish";

type Pause = "authorization" | "artifact" | "release commit";

function utc(now: number) {
  return new Date(now).toISOString().replace("Z", "000Z");
}

function previewFrame(pages: number, side: number) {
  const pageBytes = side * side * 3;
  const frame = Buffer.alloc(8 + pages * (8 + pageBytes), 255);
  frame.write("OCGP");
  frame.writeUInt16BE(0x0100, 4);
  frame.writeUInt16BE(pages, 6);
  for (let offset = 8; offset < frame.length; offset += 8 + pageBytes) {
    frame.writeUInt16BE(side, offset);
    frame.writeUInt16BE(side, offset + 2);
    frame.writeUInt32BE(pageBytes, offset + 4);
  }
  return frame;
}

export function documentWorkerFixture({
  mode = "standard",
  purpose = "sign",
  command = "preview",
  recordedCommand = command,
  ordinal = 1,
  keyVersion,
  narrow = false,
  filtered = false,
  large = false,
  fault,
  pause,
  reviewInput,
  artifactAdapter,
}: {
  mode?: "standard" | "sealed";
  purpose?: "sign" | "view";
  command?: "preview" | "download";
  recordedCommand?: DocumentSelector["selection"]["command"];
  ordinal?: number;
  keyVersion?: number;
  narrow?: boolean;
  filtered?: boolean;
  large?: boolean;
  fault?: Fault;
  pause?: Pause;
  reviewInput?: Fixture;
  artifactAdapter?: (database: DocumentDatabase) => DocumentArtifactAdapter;
} = {}) {
  const reviewPurpose = purpose === "sign" ? "signing" : "secure-send";
  const review = reviewInput ?? fixture(mode, reviewPurpose);
  if (keyVersion !== undefined) {
    review.envelope.keyVersion = keyVersion;
    for (const row of review.artifacts) row.keyVersion = keyVersion;
  }
  if (narrow) {
    review.assignment.grants[0].access = "preview-only";
    review.assignment.review.grants[0].access = "preview-only";
  }
  if (filtered) {
    review.assignment.grants.shift();
    review.assignment.review.grants.shift();
  }
  const slotOrdinal = ordinal + Number(filtered);
  const chosen = review.assignment.documents[slotOrdinal - 1];
  const normalized = review.artifacts[2 * slotOrdinal - 1];
  const pdf = Buffer.from("%PDF-1.7\nFictional normalized bytes\n%%EOF\n");
  if (!reviewInput && mode === "standard" && command === "download") {
    normalized.frame = Buffer.alloc(33 + pdf.length);
    normalized.frame.write("4f43535001", "hex");
    normalized.frameSha256 = digest(normalized.frame);
  }
  const payload =
    mode === "sealed"
      ? Buffer.from(normalized.frame)
      : command === "download"
        ? pdf
        : previewFrame(chosen.pageCount, large ? 200 : 1);
  if (fault === "output framing") payload[0] = 0;

  const { companyId, envelopeId, reviewRevisionId, reviewRevisionNumber } =
    review.review;
  const { assignmentId, principalId, contactVersionId, role } =
    review.assignment.assignments[0];
  const scope = {
    companyId,
    envelopeId,
    reviewRevisionId,
    assignmentId,
    purpose,
    attemptId: null,
  };
  const verifiedAt = Date.parse(instant);
  const stored = storedReview(review);
  const commitment = Buffer.from(stored.reviewCommitment).toString("hex");
  const browser = sessionCommandFixture(purpose, { ...scope, verifiedAt });
  const { authorityExpiresAt, session, slot } = browser.live;
  const event: SigningEvent = {
    version: 1,
    companyId,
    envelopeId,
    reviewRevisionId,
    sequence: 1,
    occurredAt: new Date(verifiedAt).toISOString(),
    type: "verified",
    principalKind: "recipient",
    principalId: assignmentId,
    sourceCommitment: commitment,
    evidenceId: id(900),
    previousDigest: SIGNING_EVENT_GENESIS,
  };
  const anchor = digestSigningEvent(event);
  if (!anchor) throw new Error("Invalid synthetic event.");
  const initialJournal = { companyId, envelopeId, count: 1, head: anchor };
  const { expiresAt } = review.terms;
  const disclosureAt = verifiedAt + 100;
  const config: DocumentConfiguration = {
    companyId,
    origin,
    purpose,
    servicePrincipalId: id(901),
    workloadExpiresAt: authorityExpiresAt + 100,
    credentialKeyVersion: 1,
    proofKeyGeneration: 1,
    loginRole: "guest_fixture",
    executionRole: "guest_document_fixture",
  };
  const physical = { loginRole: config.loginRole, backendPid: 219, xid: "52" };
  const releasePhysical = { ...physical, backendPid: 220, xid: "53" };
  const locked = (now: number) => ({
    checkedAt: now,
    state: structuredClone(browser.live),
    durable: browser.stored,
  });
  const original = {
    locked: locked(disclosureAt),
    review,
    storedReview: stored,
    history: { journalCount: 1, signatures: [] },
    access: { scope, expiresAt, checkedAt: utc(disclosureAt) },
  };
  const controller = new AbortController();
  const notice = browser.worker.notice.prepare(
    {
      origin,
      flowId: browser.flowId,
      cookie: browser.credential,
      tab: browser.tab.proof,
      proof: browser.tab.commands["open-notice"],
    },
    original,
    id(902),
    disclosureAt,
    disclosureAt + 10,
    controller.signal,
  );
  if (!notice) throw new Error("Invalid synthetic disclosure.");
  const receipt = { operationId: id(902), verifiers: notice.verifiers };
  const disclosed = notice.takeTransient(receipt, original, disclosureAt + 1);
  const grant = readGuestNotice(
    review,
    stored,
    original.history,
    original.access,
  );
  if (!disclosed || !grant) throw new Error("Invalid synthetic notice.");
  const { attemptId, ...auditScope } = scope;
  const disclosedReview = {
    ...auditScope,
    reviewRevisionNumber,
    commitment,
    mode,
    expiresAt,
    policies: {
      disclosure: review.terms.disclosureVersion,
      accessLogging: review.terms.accessLoggingVersion,
      consent: review.terms.electronicConsentVersion,
      retention: review.terms.privateEvidenceRetentionVersion,
      retentionDays: review.retentionPolicy?.retentionDays ?? null,
    },
  };
  const disclosure = {
    ...disclosedReview,
    ...receipt,
    flowId: browser.flowId,
    sessionId: session.id,
    servicePrincipalId: config.servicePrincipalId,
    transaction: { ...physical, xid: "51" },
    executionRole: "guest_notice_fixture",
    workloadExpiresAt: config.workloadExpiresAt,
    authorityExpiresAt,
    sessionExpiresAt: session.expiresAt,
    responseExpiresAt: disclosureAt + 10,
    checkedAt: utc(disclosureAt),
    recordedAt: utc(disclosureAt + 1),
    journal: { count: 1, head: anchor },
  };
  const useSelection = {
    command,
    ordinal,
    document: {
      ...grant.assignedDocuments[ordinal - 1],
      slot: chosen.documentSlot,
    },
    rendition: {
      artifactPurpose: "normalized-pdf" as const,
      resourceId: normalized.resourceId,
      ciphertextVersionId: normalized.ciphertextVersionId,
      frameSha256: normalized.frameSha256.toString("hex"),
      keyVersion: normalized.keyVersion,
    },
  };
  const artifacts = review.artifacts.map((row) => ({
    documentSlot: row.documentSlot,
    documentId: row.documentId,
    documentVersionId: row.documentVersionId,
    pageCount: review.assignment.documents[row.documentSlot - 1].pageCount,
    artifactPurpose: row.artifactPurpose as DocumentArtifact["artifactPurpose"],
    resourceId: row.resourceId,
    ciphertextVersionId: row.ciphertextVersionId,
    frameBytes: row.frame.byteLength,
    frameSha256: row.frameSha256.toString("hex"),
    keyVersion: row.keyVersion,
    sealedUploadId: row.sealedUploadId,
  }));
  const recipient = {
    assignmentId,
    principalId,
    contactVersionId,
    role,
    verificationOperationId: slot.operationId,
  };
  const releaseContext = {
    recipient,
    link: { kind: "none" },
    stageResult: purpose === "sign" ? "individual-signing" : "viewer-only",
  };

  let now = verifiedAt + 1000;
  const requestExpiresAt = now + 5000;
  const options = {
    trustedNow: () => now,
    requestExpiresAt,
    signal: controller.signal,
  };
  let resume: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  let reached: () => void = () => undefined;
  const paused = new Promise<void>((resolve) => {
    reached = resolve;
  });

  async function checkpoint(step: Pause) {
    if (pause === step) {
      reached();
      await wait;
    }
  }

  const calls: string[] = [];
  let progress = 0;
  let revoked = false;
  let prepared: PreparedDocument | undefined;
  let release: ReleasedDocument | undefined;
  let accessEvent: SigningEvent | undefined;
  let privateOnly = true;

  function authority() {
    const current = locked(now);
    if (fault === "fresh authority" && progress === 2) {
      current.state.authorityExpiresAt -= 1;
    }
    return {
      locked: current,
      access: { scope, expiresAt, checkedAt: utc(now) },
      receipt,
      review: {
        ...disclosedReview,
        attemptId,
        documents: grant?.assignedDocuments,
      },
      journal: release?.journal ?? initialJournal,
      selection: useSelection,
      ...releaseContext,
    };
  }
  function reader(selector: DocumentSelector) {
    privateOnly &&=
      same(selector.selection, { command, ordinal }) &&
      selector.flowId === browser.flowId &&
      selector.sessionId === session.id &&
      !JSON.stringify(selector).includes(browser.credential) &&
      !JSON.stringify(selector).includes(browser.tab.proof);
  }
  function ack(selector: DocumentSelector, connected: typeof physical) {
    return {
      selector,
      transaction: connected,
      source: "original",
      commandTag: "COMMIT",
      readyStatus: "I",
    };
  }

  const database: DocumentDatabase = {
    stillCurrent() {
      return !revoked;
    },
    async readAuthorization(selector) {
      calls.push("authorization");
      reader(selector);
      progress += 1;
      now += 5;
      await checkpoint("authorization");
      const current = authority();
      if (fault === "fresh proof" && progress === 2) {
        current.receipt = {
          ...receipt,
          verifiers: { ...receipt.verifiers, binding: session.verifier },
        };
      }
      if (fault === "fresh journal" && progress === 2) {
        current.journal = { ...initialJournal, head: "f".repeat(64) };
      }
      const events = [{ event, digest: anchor }];
      if (accessEvent && release) {
        events.push({ event: accessEvent, digest: release.journal.head });
      }
      return {
        authority: current,
        scopeDigest: "a".repeat(64),
        disclosure:
          fault === "disclosure"
            ? { ...disclosure, assignmentId: id(903) }
            : disclosure,
        review: {
          review,
          storedReview:
            fault === "review"
              ? { ...stored, reviewCommitment: Buffer.alloc(32) }
              : stored,
          history: { journalCount: events.length, signatures: [] },
          checkpoint: release?.journal ?? initialJournal,
          events,
        },
      };
    },
    async runPreparation(selector, use, guard) {
      calls.push("prepare");
      reader(selector);
      now += 5;
      await use(physical, {
        async prepare() {
          const result = authority();
          if (fault === "locked scope") {
            result.selection = {
              ...useSelection,
              document: { ...useSelection.document, documentId: id(904) },
            };
          }
          return {
            ...result,
            proofCheck: {
              ...physical,
              stage: "verify-document",
              operationId: selector.operationId,
              companyId,
              flowId: browser.flowId,
              sessionId: session.id,
              principal: config.servicePrincipalId,
              purpose,
              executionRole: config.executionRole,
              workloadExpiresAt: config.workloadExpiresAt,
              requestExpiresAt,
              checkedAt: utc(now),
              projection: "b".repeat(64),
            },
          };
        },
        async finish(verdict, beforeSubmit) {
          beforeSubmit();
          if (fault === "duplicate finish") beforeSubmit();
          privateOnly &&=
            verdict.disclosureOperationId === receipt.operationId &&
            same(verdict.selection, useSelection) &&
            same(verdict.journal, initialJournal);
          const result: PreparedDocument = {
            status: "prepared",
            operationId: selector.operationId,
            preparationId: id(905),
            selection: useSelection,
            journal: initialJournal,
            deadline: requestExpiresAt,
            artifacts,
          };
          prepared = result;
          return fault === "prepared artifacts"
            ? { ...result, artifacts: artifacts.slice(0, 2) }
            : result;
        },
      });
      if (fault === "expiry") now = requestExpiresAt;
      guard.beforeCommit();
      calls.push("preparation commit");
      if (fault === "preparation commit") return undefined;
      return {
        ...ack(selector, physical),
        result: prepared,
        checkedAt: utc(now),
      };
    },
    async readPreparation(selector, connected, preparationId) {
      calls.push("preparation audit");
      reader(selector);
      privateOnly &&=
        same(connected, physical) && preparationId === prepared?.preparationId;
      now += 5;
      return {
        selector,
        transaction: connected,
        executionRole: config.executionRole,
        request: {
          origin,
          proofKeyGeneration: 1,
          credentialKeyVersion: 1,
          workloadExpiresAt: config.workloadExpiresAt,
          requestExpiresAt,
        },
        scopeDigest: (fault === "preparation audit" ? "c" : "a").repeat(64),
        ...releaseContext,
        commitment,
        reviewRevisionId,
        reviewRevisionNumber,
        envelopeId,
        mode,
        disclosureOperationId: receipt.operationId,
        reviewExpiresAt: expiresAt,
        preparedAt: utc(now - 4),
        checkedAt: utc(now),
        result: prepared,
      };
    },
    async runRelease(selector, use, guard) {
      calls.push("release");
      reader(selector);
      now += 5;
      let tentative: ReleasedDocument | undefined;
      let recorded: SigningEvent | undefined;
      await use(releasePhysical, {
        async accept(verdict, beforeSubmit) {
          beforeSubmit();
          privateOnly &&=
            verdict.preparationId === prepared?.preparationId &&
            same(verdict.artifacts, artifacts) &&
            same(verdict.scope.journal, initialJournal);
          recorded = {
            ...event,
            sequence: 2,
            occurredAt: new Date(now).toISOString(),
            type: recordedCommand === "preview" ? "viewed" : "downloaded",
            evidenceId: id(906),
            previousDigest: anchor,
          };
          const head = digestSigningEvent(recorded);
          if (!head) throw new Error("Invalid synthetic release event.");
          tentative = {
            status: "released",
            operationId: selector.operationId,
            preparationId: verdict.preparationId,
            releaseId: recorded.evidenceId,
            deadline: requestExpiresAt,
            selection: useSelection,
            journal: { ...initialJournal, count: 2, head },
            output: verdict.output,
          };
          return fault === "release journal"
            ? { ...tentative, journal: initialJournal }
            : tentative;
        },
      });
      guard.beforeCommit();
      release = tentative;
      accessEvent = recorded;
      calls.push("release commit");
      await checkpoint("release commit");
      if (fault === "release commit") return undefined;
      return { ...ack(selector, releasePhysical), result: release };
    },
    async readRelease(selector, connected, releaseId) {
      calls.push("release audit");
      reader(selector);
      privateOnly &&=
        same(connected, releasePhysical) && releaseId === release?.releaseId;
      if (fault === "stale postcommit") revoked = true;
      if (!release) return undefined;
      const acceptedAt = utc(now);
      now += 5;
      return {
        companyId,
        envelopeId,
        transactionId: fault === "release audit" ? physical.xid : connected.xid,
        preparationId: release.preparationId,
        operationId: release.operationId,
        releaseId,
        journal: release.journal,
        output: release.output,
        acceptedAt,
        checkedAt: utc(now),
      };
    },
  };

  const adapter: DocumentArtifactAdapter = async (binding, guard) => {
    calls.push("artifact");
    privateOnly &&=
      binding.preparationId === prepared?.preparationId &&
      binding.operationId === prepared?.operationId &&
      same(binding.selection, useSelection) &&
      same(binding.artifacts, artifacts);
    await checkpoint("artifact");
    let offset = 0;
    return {
      scope:
        fault === "artifact scope"
          ? { ...binding, preparationId: id(907) }
          : binding,
      output: {
        kind: fault === "output kind" ? "normalized-pdf" : binding.kind,
        bytes: payload.length,
        sha256:
          fault === "output digest"
            ? "d".repeat(64)
            : digest(payload).toString("hex"),
      },
      async read(bytes) {
        guard.requireLive();
        calls.push("read");
        if (fault === "underflow") return undefined;
        if (offset === payload.length) {
          return fault === "overflow" ? Uint8Array.of(1) : undefined;
        }
        const part = new Uint8Array(payload.subarray(offset, offset + bytes));
        offset += part.byteLength;
        return part;
      },
      dispose() {
        calls.push("dispose");
      },
    };
  };

  function admit() {
    const input = browser.request(
      "open-notice",
      JSON.stringify({ flowId: browser.flowId, ordinal }),
    );
    input.path = "/signing/guest/" + command;
    const proofs = disclosed?.proofs.documents[ordinal - 1];
    input.headers["x-opencharter-csrf"] = [
      (fault === "proof" ? browser.tab.commands.logout : proofs?.[command]) ??
        browser.tab.commands["open-notice"],
    ];
    return browser.broker.readGuestCommand(input, now);
  }

  return {
    admit,
    execute: loadGuestDocumentWorker(
      config,
      database,
      artifactAdapter?.(database) ?? adapter,
    ),
    args: options,
    calls,
    payload,
    pages: chosen.pageCount,
    controller,
    paused,
    resume,
    expired() {
      now = requestExpiresAt;
    },
    revoke() {
      revoked = true;
    },
    released: () => release,
    privateOnly: () => privateOnly,
  };
}
