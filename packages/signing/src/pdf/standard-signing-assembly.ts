// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { addAbortListener } from "node:events";
import { isDeepStrictEqual, types } from "node:util";
import type { z } from "zod";
import {
  runGrantSealPhase,
  runStandardSealPhase,
} from "../activation/standard-seal-gate.ts";
import {
  readCheckedGrantSealManifest,
  readCheckedStandardSealManifest,
  sealTimeMs,
} from "../activation/standard-seal-manifest.ts";
import {
  openEnvelopePayload,
  sealEnvelopePayload,
} from "../envelope-payloads.ts";
import {
  frameOverhead,
  isRecord,
  readData,
} from "../review-commitment-projections.ts";
import {
  decodeStandardPdfFrame,
  encodeStandardPdfFrame,
} from "../standard-pdf-frame.ts";
import { embedIssuedPdfSeal } from "./embed-token.ts";
import {
  parseGrantAssemblyCommit,
  parseGrantAssemblyIssuance,
  parseGrantAssemblyOperation,
  parseGrantAssemblyRelease,
  type GrantAssemblyOperation,
} from "./grant-signing-assembly-evidence.ts";
import { matchPdfIssuanceEvidence } from "./issuance-evidence.ts";
import { readPdfDrawingCancellation } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  verifyIssuedPdfSealCoverage,
  type PdfSealCoverage,
} from "./seal-coverage.ts";
import {
  encodeIssuedSealReservation,
  PDF_SEAL_PROFILE_V1,
} from "./seal-reservation.ts";
import {
  assemblyCandidates,
  assemblyOperation,
  assemblySnapshot,
  authorizeAssemblyReply,
  committedAssembly,
  observedPdfCms,
  observedPdfLayout,
  openAssemblyReply,
} from "./standard-signing-assembly-evidence.ts";
import {
  verifyGrantSigningAssemblyManifest,
  verifyStandardSigningAssemblyManifest,
} from "./standard-signing-manifest.ts";
import {
  readStagedGrantSigningSet,
  readStagedStandardSigningSet,
} from "./standard-signing-set.ts";
import { PdfValueReader } from "./values.ts";

const mode = "standard";
const purpose = "sealed-pdf";
const profile = PDF_SEAL_PROFILE_V1;

type Lease = Parameters<Parameters<typeof readStagedStandardSigningSet>[3]>[0];
type LiveSlot = Lease["slots"][number];
type Records = Parameters<typeof verifyStandardSigningAssemblyManifest>[1];
type Operation = Readonly<z.output<typeof assemblyOperation>>;
type Candidate = Readonly<z.output<typeof assemblyCandidates>[number]>;
type Release = z.output<typeof authorizeAssemblyReply>;
type OpenReply = z.output<typeof openAssemblyReply>;
type Issuance = Omit<OpenReply, "cmsHex">;
type Phase = "authorize-assembly" | "open-assembly-slot" | "release-assembly";
type SealAdapters = Parameters<typeof runStandardSealPhase>[4];
type GrantSealAdapters = Parameters<typeof runGrantSealPhase>[4];
type GrantRecords = Parameters<typeof verifyGrantSigningAssemblyManifest>[1];
type Scope = Readonly<{
  companyId: string;
  envelopeId: string;
  reviewRevisionId: string;
}>;
type Artifact = Readonly<{
  resourceId: string;
  ciphertextVersionId: string;
  frameSha256: string;
  byteLength: number;
  keyVersion: number;
  attemptId: string;
  documentSlot: number;
}>;
type ProtectedOutput = Readonly<{ artifact: Artifact; frame: Blob }>;
type CandidateArtifact = Pick<
  Artifact,
  "resourceId" | "ciphertextVersionId" | "frameSha256"
>;
type ObservedFile = Readonly<{
  byteLength: number;
  byteAt(offset: number): number | undefined;
}>;
type AdmittedOperation = Readonly<{
  operation: unknown;
  admissionSignal: AbortSignal;
}>;
type AssemblyAdapters<O extends Operation, R, S> = Readonly<{
  seal: S;
  admission(phase: Phase, operation: O, slot: number | null): Promise<object>;
  /** Read the current independently authenticated T251 records and candidate frame identities. */
  readManifest(lease: Lease): Promise<R>;
  /** Load the exact independently authenticated candidate ciphertext revision. */
  readProtectedCandidate(
    operation: O,
    candidate: Candidate,
    signal: AbortSignal,
  ): Promise<Readonly<{ artifact: CandidateArtifact; frame: Blob }>>;
  /** Authenticate the operation while the caller and staging lease remain live. */
  readOperation(signal: AbortSignal): Promise<AdmittedOperation>;
  /** Confirm the T260 authorize transaction settled before returning its reply. */
  authorize(operation: O, signal: AbortSignal): Promise<unknown>;
  /** Independently authenticate the exact live operation, audit and complete committed set. */
  readCommittedRelease(
    operation: O,
    auditId: string,
    signal: AbortSignal,
  ): Promise<unknown>;
  /** Confirm settlement of this exact T260 open before releasing its staged CMS. */
  openSlot(
    operation: O,
    auditId: string,
    slot: number,
    signal: AbortSignal,
  ): Promise<unknown>;
  /** Reopen the exact private provisional ciphertext revision without publishing it. */
  reopenProtected(
    output: ProtectedOutput,
    signal: AbortSignal,
  ): Promise<ProtectedOutput>;
  /** Measure this exact file with an independent PDF parser and coverage reader. */
  observeLayout(pdf: ObservedFile, signal: AbortSignal): Promise<unknown>;
  /** Validate the CMS extracted from this exact PDF against the detached content and selected leaf. */
  observeCms(
    pdf: ObservedFile,
    leafPin: string,
    signal: AbortSignal,
  ): Promise<unknown>;
}>;
type Adapters = AssemblyAdapters<Operation, Records, SealAdapters>;
type GrantAdapters = AssemblyAdapters<
  GrantAssemblyOperation,
  GrantRecords,
  GrantSealAdapters
>;
type Input<A = Adapters> = Readonly<{
  staged: object;
  attempt: object;
  runtime: object;
  checkedManifest: object;
  envelopeKey: Uint8Array;
  signal: AbortSignal;
  nowMs(): number;
  adapters: A;
}>;

function requireAssembly(condition: unknown): asserts condition {
  if (!condition) throw new Error("Standard signing assembly denied.");
}

function hash(bytes: Uint8Array | string) {
  return createHash("sha256").update(bytes).digest("hex");
}

function matchPdf(
  coverage: PdfSealCoverage,
  blank: PdfSealCoverage,
  sealed: { fileSha256: string; coveredSha256: string; tokenSha256: string },
) {
  requireAssembly(isDeepStrictEqual(coverage, { ...blank, ...sealed }));
}

async function checkPdf(
  bytes: Uint8Array,
  blank: PdfSealCoverage,
  sealed: { fileSha256: string; coveredSha256: string; tokenSha256: string },
  der: Uint8Array,
  issued: Issuance,
  current: () => void,
  adapters: Pick<Adapters, "observeLayout" | "observeCms">,
  signal: AbortSignal,
) {
  const coverage = await verifyIssuedPdfSealCoverage(
    new PdfValueReader(bytes),
    {
      profile,
      validatedDer: der,
      tokenSha256: issued.tokenSha256,
    },
  );
  matchPdf(coverage, blank, sealed);
  current();
  async function observe(read: (pdf: ObservedFile) => Promise<unknown>) {
    let readable = true;
    const pdf = Object.freeze({
      byteLength: bytes.byteLength,
      byteAt(offset: number) {
        if (readable && !signal.aborted && Number.isSafeInteger(offset)) {
          return bytes[offset];
        }
      },
    });
    try {
      return await read(pdf);
    } finally {
      readable = false;
    }
  }
  const layout = observedPdfLayout.parse(
    assemblySnapshot(
      await observe((pdf) => adapters.observeLayout(pdf, signal)),
    ),
  );
  current();
  requireAssembly(
    isDeepStrictEqual(layout, {
      byteRange: coverage.byteRange,
      coveredSha256: coverage.coveredSha256,
      tokenSha256: coverage.tokenSha256,
      fileSha256: coverage.fileSha256,
    }),
  );
  const cms = observedPdfCms.parse(
    assemblySnapshot(
      await observe((pdf) =>
        adapters.observeCms(pdf, issued.leafFingerprintSha256, signal),
      ),
    ),
  );
  current();
  requireAssembly(
    isDeepStrictEqual(cms, {
      coveredSha256: coverage.coveredSha256,
      fileSha256: coverage.fileSha256,
      cmsSha256: issued.cmsSha256,
      leafFingerprintSha256: issued.leafFingerprintSha256,
    }),
  );
  return coverage;
}

function readProtectedFrame(
  output: unknown,
  expectedArtifact: CandidateArtifact | Artifact,
  expectedSize: number,
) {
  requireAssembly(isRecord(output));
  const artifact = readData(output, "artifact");
  const frame = readData(output, "frame");
  requireAssembly(
    isDeepStrictEqual(assemblySnapshot(artifact), expectedArtifact),
  );
  requireAssembly(
    !types.isProxy(frame) &&
      frame instanceof Blob &&
      Reflect.get(Blob.prototype, "size", frame) === expectedSize,
  );
  return Blob.prototype.arrayBuffer.call(frame);
}

/** Bind the authorized envelope key to the already committed T251 ciphertext. */
async function verifyCandidateKey<O extends Operation>(
  candidate: Candidate,
  operation: O,
  scope: Scope,
  keyVersion: number,
  envelopeKey: Uint8Array,
  adapters: Pick<
    AssemblyAdapters<O, unknown, unknown>,
    "readProtectedCandidate"
  >,
  signal: AbortSignal,
  current: () => void,
) {
  const expected = {
    resourceId: candidate.resourceId,
    ciphertextVersionId: candidate.ciphertextVersionId,
    frameSha256: candidate.frameSha256,
  };
  const stored = await adapters.readProtectedCandidate(
    operation,
    Object.freeze(candidate),
    signal,
  );
  current();
  const frame = new Uint8Array(
    await readProtectedFrame(
      stored,
      expected,
      candidate.byteLength + frameOverhead,
    ),
  );
  let plaintext: ReturnType<typeof openEnvelopePayload> | undefined;
  try {
    current();
    const purpose = "seal-candidate";
    const decoded = decodeStandardPdfFrame(
      frame,
      purpose,
      candidate.byteLength,
    );
    requireAssembly(decoded.frameSha256 === expected.frameSha256);
    plaintext = openEnvelopePayload(
      envelopeKey,
      { ...scope, mode, purpose, resourceId: expected.resourceId, keyVersion },
      decoded.payload,
    );
    requireAssembly(
      plaintext.byteLength === candidate.byteLength &&
        hash(plaintext) === candidate.fileSha256,
    );
  } finally {
    frame.fill(0);
    plaintext?.fill(0);
  }
}

async function protectSlot(
  live: LiveSlot,
  issued: Issuance,
  der: Uint8Array,
  scope: Scope,
  keyVersion: number,
  envelopeKey: Uint8Array,
  adapters: Pick<Adapters, "reopenProtected" | "observeLayout" | "observeCms">,
  signal: AbortSignal,
  current: () => void,
  remainingSetBytes: number,
) {
  const blank = live.coverage;
  let token: Uint8Array | undefined;
  let candidate: Uint8Array<ArrayBuffer> | undefined;
  let finalBytes: Uint8Array<ArrayBuffer> | undefined;
  let opened: ReturnType<typeof openEnvelopePayload> | undefined;
  let frame: Uint8Array<ArrayBuffer> | undefined;
  const clear = () => {
    der.fill(0);
    token?.fill(0);
    candidate?.fill(0);
    finalBytes?.fill(0);
    opened?.fill(0);
    frame?.fill(0);
  };
  const cancellation = addAbortListener(signal, clear);
  try {
    current();
    requireAssembly(hash(der) === issued.cmsSha256);
    const reservation = await encodeIssuedSealReservation(profile, der);
    token = reservation?.token;
    requireAssembly(reservation?.tokenSha256 === issued.tokenSha256);
    current();

    const used = await live.transferPdf((source) => {
      current();
      requireAssembly(source.byteLength === live.usage.bytes);
      candidate = new Uint8Array(source.byteLength);
      for (let index = 0; index < candidate.length; index += 1) {
        const byte = source.byteAt(index);
        requireAssembly(byte !== undefined);
        candidate[index] = byte;
      }
    });
    requireAssembly(used && candidate);
    current();
    const byteLength = candidate.byteLength;
    const expectation = {
      mode,
      profile,
      remainingSetBytes,
      candidateByteLength: byteLength,
      candidateFileSha256: blank.fileSha256,
      coveredSha256: issued.coveredSha256,
      tokenSha256: issued.tokenSha256,
    } as const;
    let sealed: Awaited<ReturnType<typeof embedIssuedPdfSeal>> | undefined =
      await embedIssuedPdfSeal(new Blob([candidate]), token, der, expectation);
    const { fileSha256, coveredSha256, tokenSha256 } = sealed;
    const measurements = { fileSha256, coveredSha256, tokenSha256 };
    finalBytes = new Uint8Array(await sealed.pdf.arrayBuffer());
    sealed = undefined;
    current();
    candidate.fill(0);
    await checkPdf(
      finalBytes,
      blank,
      measurements,
      der,
      issued,
      current,
      adapters,
      signal,
    );

    const context = {
      ...scope,
      mode,
      purpose,
      resourceId: randomUUID(),
      keyVersion,
    } as const;
    const encrypted = sealEnvelopePayload(envelopeKey, context, finalBytes);
    const stored = encodeStandardPdfFrame(encrypted, purpose, byteLength);
    frame = stored.frame;
    const artifact = Object.freeze({
      resourceId: context.resourceId,
      ciphertextVersionId: randomUUID(),
      frameSha256: stored.frameSha256,
      byteLength,
      keyVersion,
      attemptId: issued.attemptId,
      documentSlot: issued.slot,
    });
    const protectedOutput = Object.freeze({
      artifact,
      frame: new Blob([frame]),
    });
    finalBytes.fill(0);
    const reopened = await adapters.reopenProtected(protectedOutput, signal);
    current();
    const restoredFrame = new Uint8Array(
      await readProtectedFrame(reopened, artifact, frame.byteLength),
    );
    try {
      current();
      const decoded = decodeStandardPdfFrame(
        restoredFrame,
        purpose,
        byteLength,
      );
      requireAssembly(decoded.frameSha256 === artifact.frameSha256);
      opened = openEnvelopePayload(envelopeKey, context, decoded.payload);
    } finally {
      restoredFrame.fill(0);
    }
    requireAssembly(opened.byteLength === byteLength);
    const measured = await checkPdf(
      opened,
      blank,
      measurements,
      der,
      issued,
      current,
      adapters,
      signal,
    );
    current();
    return Object.freeze({ ...protectedOutput, measured });
  } finally {
    cancellation[Symbol.dispose]();
    clear();
  }
}

type Manifest = NonNullable<ReturnType<typeof readCheckedStandardSealManifest>>;
type GrantManifest = NonNullable<
  ReturnType<typeof readCheckedGrantSealManifest>
>;
type PhaseRequest = Readonly<{
  scope: Manifest["certificate"]["scope"];
  purpose: "standard-document-seal";
  attemptId: string;
  manifestSha256: string;
  operationId: string;
  supervisorEpoch: string;
  phase: Phase;
  slot: number | null;
  transactionId: null;
}>;
type VerifiedManifest = ReturnType<
  typeof verifyStandardSigningAssemblyManifest
>;
type AssemblyChecks<O extends Operation, R, S, M extends Manifest> = Readonly<{
  readStagedSet: typeof readStagedStandardSigningSet;
  readCheckedManifest(handle: unknown): M | null;
  readOperation(raw: unknown, manifest: M): O;
  verifyManifest(
    lease: Lease,
    records: R,
    digest: string,
    nowMs: Input["nowMs"],
    envelopeKey: Uint8Array,
  ): VerifiedManifest;
  runPhase(
    checkedManifest: object,
    request: PhaseRequest,
    admission: object,
    seal: S,
    operation: O,
    operate: () => Promise<void>,
  ): Promise<true | null>;
  readRelease(raw: unknown, operation: O): Release;
  readCommit(raw: unknown, operation: O): { operation: O; reply: Release };
  readIssued(raw: unknown, operation: O, issuer: string): OpenReply;
}>;

const standardChecks: AssemblyChecks<
  Operation,
  Records,
  SealAdapters,
  Manifest
> = {
  readStagedSet: readStagedStandardSigningSet,
  readCheckedManifest: readCheckedStandardSealManifest,
  readOperation: (raw) => assemblyOperation.parse(assemblySnapshot(raw)),
  verifyManifest: verifyStandardSigningAssemblyManifest,
  runPhase: (handle, request, admission, seal, _operation, operate) =>
    runStandardSealPhase(handle, request, admission, null, seal, operate),
  readRelease: (raw) => authorizeAssemblyReply.parse(assemblySnapshot(raw)),
  readCommit: (raw) => committedAssembly.parse(assemblySnapshot(raw)),
  readIssued: (raw) => openAssemblyReply.parse(assemblySnapshot(raw)),
};

const grantChecks: AssemblyChecks<
  GrantAssemblyOperation,
  GrantRecords,
  GrantSealAdapters,
  GrantManifest
> = {
  readStagedSet: readStagedGrantSigningSet,
  readCheckedManifest: readCheckedGrantSealManifest,
  readOperation(raw, { freeze, grant, sendEvidenceId }) {
    const operation = parseGrantAssemblyOperation(raw);
    const { sealApproval } = operation;
    requireAssembly(
      operation.sendOperationId === freeze.sendOperationId &&
        operation.decisionId === sealApproval.evidenceId &&
        operation.decisionId !== operation.sendOperationId &&
        sealApproval.evidenceId !== sendEvidenceId &&
        sealApproval.profile === grant.profile &&
        operation.issuedAtMs >= sealApproval.decidedAtMs &&
        operation.expiresAtMs <= sealApproval.expiresAtMs,
    );
    return Object.freeze({
      ...operation,
      sealApproval: freezeApproval(sealApproval),
    });
  },
  verifyManifest: verifyGrantSigningAssemblyManifest,
  runPhase(handle, request, admission, seal, operation, operate) {
    return runGrantSealPhase(
      handle,
      {
        ...request,
        profile: operation.sealApproval.profile,
        sealOperationId: operation.sealApproval.operationId,
      },
      admission,
      null,
      seal,
      operate,
      ({ approval, notAfterMs }) => {
        requireAssembly(
          isDeepStrictEqual(approval, operation.sealApproval) &&
            operation.expiresAtMs <= notAfterMs,
        );
      },
    );
  },
  readRelease: parseGrantAssemblyRelease,
  readCommit: parseGrantAssemblyCommit,
  readIssued: parseGrantAssemblyIssuance,
};

function freezeApproval(approval: GrantAssemblyOperation["sealApproval"]) {
  Object.freeze(approval.administrator);
  Object.freeze(approval.scope);
  Object.freeze(approval.slots);
  return Object.freeze(approval);
}

function verifyRelease(
  release: Release,
  operation: Operation,
  lease: Lease,
  candidates: z.output<typeof assemblyCandidates>,
) {
  requireAssembly(
    release.attemptId === operation.attemptId &&
      release.decisionId === operation.decisionId &&
      release.operationId === operation.operationId &&
      release.slots.length === lease.slots.length &&
      candidates.length === release.slots.length,
  );
  const seen = new Set([
    operation.decisionId,
    operation.operationId,
    operation.attemptId,
    release.assemblyAuditId,
  ]);
  requireAssembly(seen.size === 4);
  for (const [index, entry] of release.slots.entries()) {
    const [
      slot,
      document,
      version,
      resource,
      ciphertext,
      receipt,
      issuer,
      covered,
    ] = entry;
    const live = lease.slots[index];
    const pinned = candidates[index];
    requireAssembly(
      slot === index + 1 &&
        slot === live.pixels.documentSlot &&
        slot === pinned.documentSlot &&
        document === pinned.documentId &&
        version === pinned.sourceVersionId &&
        resource === pinned.resourceId &&
        ciphertext === pinned.ciphertextVersionId &&
        covered === live.coverage.coveredSha256 &&
        !seen.has(receipt) &&
        issuer !== receipt &&
        !seen.has(issuer),
    );
    seen.add(receipt);
    seen.add(issuer);
  }
}

function verifyIssued(
  issued: Issuance,
  operation: Operation,
  release: Release,
  index: number,
) {
  const [
    slot,
    document,
    version,
    resource,
    ciphertext,
    receipt,
    ,
    covered,
    token,
    cms,
  ] = release.slots[index];
  requireAssembly(
    issued.slot === slot &&
      issued.documentId === document &&
      issued.sourceVersionId === version &&
      issued.candidateResourceId === resource &&
      issued.candidateVersionId === ciphertext &&
      issued.receiptId === receipt &&
      issued.coveredSha256 === covered &&
      issued.tokenSha256 === token &&
      issued.cmsSha256 === cms &&
      issued.manifestSha256 === operation.manifestSha256 &&
      issued.leafFingerprintSha256 === operation.leafFingerprintSha256 &&
      issued.certificateVersion === operation.certificateVersion &&
      issued.attemptId === operation.attemptId &&
      issued.decisionId === operation.decisionId &&
      issued.operationId === operation.operationId &&
      issued.assemblyAuditId === release.assemblyAuditId,
  );
}

type VerifiedReview = NonNullable<
  ReturnType<typeof verifyStandardSigningAssemblyManifest>
>["review"];
type CompletedArtifact = Awaited<ReturnType<typeof protectSlot>>;
type ActiveCertificate = NonNullable<Manifest["certificate"]["active"]>;

function completionSlot(
  { artifact, frame, measured: coverage }: CompletedArtifact,
  issued: Issuance,
  review: VerifiedReview,
  scope: Scope,
  sealCertificate: Readonly<{
    scope: Manifest["certificate"]["scope"];
    recordSha256: string;
    version: ActiveCertificate["version"];
    generation: Manifest["certificate"]["generation"];
    leafFingerprintSha256: string;
    profile: typeof profile;
  }>,
) {
  const { slot, manifestSha256, attemptId } = issued;
  const index = slot - 1;
  const issuance = {
    mode,
    ...scope,
    finalizationId: attemptId,
    documentSlot: slot,
    documentId: issued.documentId,
    sourceVersionId: issued.sourceVersionId,
    manifestSha256,
    profile,
    leafFingerprintSha256: issued.leafFingerprintSha256,
  } as const;
  const receipt = {
    ...issuance,
    coveredSha256: issued.coveredSha256,
    tokenSha256: issued.tokenSha256,
  };
  const selection = Object.freeze({
    ...issuance,
    artifactVersionId: artifact.ciphertextVersionId,
  });
  const completion = Object.freeze({
    ...selection,
    fileSha256: coverage.fileSha256,
  });
  const measured = Object.freeze({
    mode,
    profile,
    artifactVersionId: artifact.ciphertextVersionId,
    leafFingerprintSha256: issued.leafFingerprintSha256,
    coveredSha256: coverage.coveredSha256,
    tokenSha256: coverage.tokenSha256,
    fileSha256: coverage.fileSha256,
  });
  matchPdfIssuanceEvidence(selection, receipt, completion, measured);
  return Object.freeze({
    artifact,
    frame,
    measured,
    evidence: Object.freeze({
      source: Object.freeze({ ...review.originalIdentities[index] }),
      rendition: Object.freeze({ ...review.renditions[index] }),
      issuanceReceiptId: issued.receiptId,
      receipt: Object.freeze({
        ...receipt,
        sealCertificate,
        receiptId: issued.receiptId,
      }),
      completion,
    }),
  });
}

async function assembleLease<O extends Operation, R, S, M extends Manifest>(
  lease: Lease,
  input: Pick<
    Input<AssemblyAdapters<O, R, S>>,
    "adapters" | "checkedManifest" | "envelopeKey" | "nowMs" | "signal"
  >,
  manifest: M,
  operation: O,
  checks: AssemblyChecks<O, R, S, M>,
) {
  const { adapters, signal } = input;
  const { freeze, certificate, manifestSha256 } = manifest;
  const { companyId, envelopeId, reviewRevisionId } = freeze.scope;
  const { attemptId } = freeze;
  const scope = { companyId, envelopeId, reviewRevisionId };
  const active = certificate.active;
  requireAssembly(active);
  requireAssembly(
    operation.companyId === companyId &&
      operation.envelopeId === envelopeId &&
      operation.reviewRevisionId === reviewRevisionId &&
      operation.attemptId === attemptId &&
      operation.manifestSha256 === manifestSha256 &&
      operation.certificateGeneration === certificate.generation &&
      operation.certificateVersion === active.version &&
      operation.leafFingerprintSha256 === active.leafPinSha256 &&
      operation.serviceId === freeze.service.serviceId &&
      operation.serviceVersionId === freeze.service.serviceVersionId &&
      operation.operationId !== freeze.operationId &&
      operation.operationId !== freeze.sendOperationId &&
      operation.issuedAtMs >= freeze.issuedAtMs &&
      operation.expiresAtMs <= freeze.expiresAtMs &&
      lease.journalHead === freeze.journalHead,
  );
  let last = operation.issuedAtMs;
  function current() {
    signal.throwIfAborted();
    const now = sealTimeMs.parse(input.nowMs());
    requireAssembly(
      lease.isCurrent() && now >= last && now < operation.expiresAtMs,
    );
    last = now;
  }
  async function records() {
    current();
    const loaded = await adapters.readManifest(lease);
    current();
    const checked = checks.verifyManifest(
      lease,
      loaded,
      manifestSha256,
      input.nowMs,
      input.envelopeKey,
    );
    requireAssembly(checked);
    return {
      candidates: assemblyCandidates.parse(checked.candidates),
      review: checked.review,
    };
  }
  async function phase(
    action: Phase,
    slot: number | null,
    operate: () => Promise<void>,
  ) {
    current();
    const admission = await adapters.admission(action, operation, slot);
    current();
    const ran = await checks.runPhase(
      input.checkedManifest,
      {
        scope: certificate.scope,
        purpose: "standard-document-seal",
        attemptId,
        manifestSha256,
        operationId: operation.operationId,
        supervisorEpoch: operation.supervisorEpoch,
        phase: action,
        slot,
        transactionId: null,
      },
      admission,
      adapters.seal,
      operation,
      async () => {
        current();
        await operate();
        current();
      },
    );
    current();
    requireAssembly(ran);
  }

  let release: Release | undefined;
  await phase("authorize-assembly", null, async () => {
    const { candidates } = await records();
    const approved = checks.readRelease(
      await adapters.authorize(operation, signal),
      operation,
    );
    current();
    verifyRelease(approved, operation, lease, candidates);
    release = approved;
  });
  requireAssembly(release);
  const authorized = release;
  async function recheckRelease() {
    const checked = await records();
    const committed = checks.readCommit(
      await adapters.readCommittedRelease(
        operation,
        authorized.assemblyAuditId,
        signal,
      ),
      operation,
    );
    current();
    requireAssembly(
      isDeepStrictEqual(committed.operation, operation) &&
        isDeepStrictEqual(committed.reply, authorized),
    );
    verifyRelease(committed.reply, operation, lease, checked.candidates);
    return checked;
  }

  const sealCertificate = Object.freeze({
    scope: Object.freeze(certificate.scope),
    recordSha256: certificate.recordSha256,
    version: active.version,
    generation: certificate.generation,
    leafFingerprintSha256: active.leafPinSha256,
    profile,
  });
  async function openResult(slot: number, index: number) {
    const { cmsHex, ...issued } = checks.readIssued(
      await adapters.openSlot(
        operation,
        authorized.assemblyAuditId,
        slot,
        signal,
      ),
      operation,
      authorized.slots[index][6],
    );
    current();
    verifyIssued(issued, operation, authorized, index);
    return { issued, der: Buffer.from(cmsHex, "hex") };
  }
  const slots: ReturnType<typeof completionSlot>[] = [];
  let remainingBytes: number = pdfProcessingLimits.bytesPerSet;
  for (const [index, live] of lease.slots.entries()) {
    const slot = index + 1;
    await phase("open-assembly-slot", slot, async () => {
      const { review, candidates } = await recheckRelease();
      requireAssembly(typeof review.keyVersion === "number");
      await verifyCandidateKey(
        candidates[index],
        operation,
        scope,
        review.keyVersion,
        input.envelopeKey,
        adapters,
        signal,
        current,
      );
      current();
      const { issued, der } = await openResult(slot, index);
      const protectedSlot = await protectSlot(
        live,
        issued,
        der,
        scope,
        review.keyVersion,
        input.envelopeKey,
        adapters,
        signal,
        current,
        remainingBytes,
      );
      remainingBytes -= protectedSlot.artifact.byteLength;
      slots.push(
        completionSlot(protectedSlot, issued, review, scope, sealCertificate),
      );
    });
  }
  await phase("release-assembly", null, async () => {
    await recheckRelease();
    requireAssembly(slots.length === lease.slots.length);
  });
  return Object.freeze({
    completedAtMs: last,
    scope: Object.freeze(freeze.scope),
    attemptId,
    manifestSha256,
    journal: Object.freeze({
      count: freeze.journalCount,
      head: freeze.journalHead,
    }),
    sealCertificate,
    operation,
    assemblyAuditId: authorized.assemblyAuditId,
    slots: Object.freeze(slots),
  });
}

type Assembled<O extends Operation> = Awaited<
  ReturnType<typeof assembleLease<O, unknown, unknown, Manifest>>
>;
type GrantAssembled = ReturnType<typeof bindGrantInstrument>;
type Entry<A> = {
  output: A;
  custody: Pick<Input, "attempt" | "runtime" | "signal" | "nowMs">;
  retirement: Disposable;
};

declare const assemblyBrand: unique symbol;
type Handle = { readonly [assemblyBrand]: true };
declare const grantAssemblyBrand: unique symbol;
type GrantHandle = { readonly [grantAssemblyBrand]: true };
const assemblies = new WeakMap<Handle, Entry<Assembled<Operation>>>();
const grantAssemblies = new WeakMap<GrantHandle, Entry<GrantAssembled>>();

function bindGrantInstrument(
  output: Assembled<GrantAssemblyOperation>,
  { grant }: GrantManifest,
) {
  const { documentId, documentVersionId } = grant.instrument;
  const found = output.slots.filter(
    ({ evidence }) =>
      evidence.completion.documentId === documentId &&
      evidence.completion.sourceVersionId === documentVersionId,
  );
  requireAssembly(found.length === 1);
  const [{ artifact, evidence, measured }] = found;
  return Object.freeze({
    ...output,
    instrument: Object.freeze({
      profile: grant.profile,
      originSha256: grant.originSha256,
      instrumentBindingSha256: grant.instrumentBindingSha256,
      partyBindingSha256: grant.partyBindingSha256,
      documentId,
      sourceVersionId: documentVersionId,
      documentSlot: evidence.completion.documentSlot,
      issuanceReceiptId: evidence.issuanceReceiptId,
      artifact,
      fileSha256: measured.fileSha256,
    }),
  });
}

async function assembleSigningSet<
  O extends Operation,
  R,
  S,
  M extends Manifest,
  H extends object,
  A extends Assembled<O>,
>(
  input: Input<AssemblyAdapters<O, R, S>>,
  checks: AssemblyChecks<O, R, S, M>,
  custody: WeakMap<H, Entry<A>>,
  bindOutput: (output: Assembled<O>, manifest: M) => A,
): Promise<H | null> {
  try {
    const {
      staged,
      attempt,
      runtime,
      checkedManifest,
      envelopeKey,
      signal: callerSignal,
      nowMs,
      adapters,
    } = input;
    let completed: { output: A; signal: AbortSignal } | undefined;
    const consumed = await checks.readStagedSet(
      staged,
      attempt,
      runtime,
      async (lease) => {
        const manifest = checks.readCheckedManifest(checkedManifest);
        requireAssembly(manifest && envelopeKey.byteLength === 32);
        const staging = readPdfDrawingCancellation(readData(attempt, "owner"));
        requireAssembly(staging);
        const authenticationSignal = AbortSignal.any([
          callerSignal,
          lease.retirementSignal,
        ]);
        if (authenticationSignal.aborted) {
          staging.revoke();
          authenticationSignal.throwIfAborted();
        }
        const authentication = addAbortListener(
          authenticationSignal,
          staging.revoke,
        );
        let admitted: unknown;
        try {
          admitted = await adapters.readOperation(authenticationSignal);
          authenticationSignal.throwIfAborted();
        } finally {
          authentication[Symbol.dispose]();
        }
        requireAssembly(isRecord(admitted));
        const operation = checks.readOperation(
          readData(admitted, "operation"),
          manifest,
        );
        Object.freeze(operation);
        const admissionSignal = readData(admitted, "admissionSignal");
        requireAssembly(admissionSignal instanceof AbortSignal);
        const lifetime = operation.expiresAtMs - sealTimeMs.parse(nowMs());
        requireAssembly(
          lifetime > 0 && operation.expiresAtMs <= manifest.freeze.expiresAtMs,
        );
        const operationSignal = AbortSignal.any([
          callerSignal,
          admissionSignal,
          AbortSignal.timeout(lifetime),
        ]);
        const signal = AbortSignal.any([
          operationSignal,
          lease.retirementSignal,
        ]);
        signal.throwIfAborted();
        const ownedKey = Buffer.from(envelopeKey);
        let cancellation: Disposable | undefined;
        try {
          cancellation = addAbortListener(signal, () => {
            ownedKey.fill(0);
            staging.revoke();
          });
          signal.throwIfAborted();
          const output = await assembleLease(
            lease,
            { adapters, checkedManifest, envelopeKey: ownedKey, nowMs, signal },
            manifest,
            operation,
            checks,
          );
          completed = {
            output: bindOutput(output, manifest),
            signal: operationSignal,
          };
        } finally {
          ownedKey.fill(0);
          cancellation?.[Symbol.dispose]();
        }
      },
    );
    requireAssembly(consumed && completed);
    const { output, signal: operationSignal } = completed;
    const now = sealTimeMs.parse(nowMs());
    const remaining = output.operation.expiresAtMs - now;
    requireAssembly(now >= output.completedAtMs && remaining > 0);
    const signal = AbortSignal.any([
      operationSignal,
      AbortSignal.timeout(remaining),
    ]);
    signal.throwIfAborted();
    const handle = Object.freeze({}) as H;
    const retirement = addAbortListener(signal, () => {
      custody.delete(handle);
    });
    custody.set(handle, {
      output,
      custody: { attempt, runtime, signal, nowMs },
      retirement,
    });
    return handle;
  } catch {
    return null;
  }
}

/** Keep complete protected outputs private to the original attempt and finalizer. */
export function assembleStandardSigningSet(input: Input) {
  return assembleSigningSet(input, standardChecks, assemblies, (output) => {
    return output;
  });
}

/** Assemble one authorized T283 grant set and retain the exact instrument evidence. */
export function assembleGrantSigningSet(input: Input<GrantAdapters>) {
  return assembleSigningSet(
    input,
    grantChecks,
    grantAssemblies,
    bindGrantInstrument,
  );
}

/** Check whether the private handoff still owns the protected set. */
export function hasAssembledStandardSigningSet(handle: Handle) {
  return assemblies.has(handle);
}

/** Consume a whole protected set once inside the private completion service. */
export function takeAssembledStandardSigningSet(
  handle: Handle,
  attempt: object,
  runtime: object,
) {
  return takeAssembly(assemblies, handle, attempt, runtime);
}

/** Consume one complete grant assembly from its separate private custody. */
export function takeAssembledGrantSigningSet(
  handle: GrantHandle,
  attempt: object,
  runtime: object,
) {
  return takeAssembly(grantAssemblies, handle, attempt, runtime);
}

function takeAssembly<H extends object, A extends Assembled<Operation>>(
  custody: WeakMap<H, Entry<A>>,
  handle: H,
  attempt: object,
  runtime: object,
) {
  const found = custody.get(handle);
  if (!found) return null;
  custody.delete(handle);
  found.retirement[Symbol.dispose]();
  if (attempt !== found.custody.attempt || runtime !== found.custody.runtime) {
    return null;
  }
  try {
    const now = sealTimeMs.parse(found.custody.nowMs());
    return !found.custody.signal.aborted &&
      now >= found.output.completedAtMs &&
      now < found.output.operation.expiresAtMs
      ? found.output
      : null;
  } catch {
    return null;
  }
}
