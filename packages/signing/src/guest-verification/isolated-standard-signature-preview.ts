// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import {
  createDraftDisplay,
  readReadyDraftDisplay,
} from "../draft/preview-display.ts";
import type { CommittedDraftConsent } from "../guest-proofs/draft-context.ts";
import { requireFixture } from "../guest-redemption/isolated-session.ts";
import { createPdfDrawingCancellation } from "../pdf/job-cancellation.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import { writer } from "../pdf/signing-mark-preview.fixture.ts";
import type { standardDrawingFixture } from "../pdf/standard-signing-mark-drawing.fixture.ts";
import {
  createStandardSigningPreviewDraft,
  type PreviewAuthority,
  type PreviewSnapshot,
} from "../pdf/standard-signing-preview-authority.ts";
import {
  readStagedStandardSigningPreviewSet,
  stageStandardSigningPreviewSet,
} from "../pdf/standard-signing-preview-set.ts";
import {
  budget,
  observe,
  wholeSetPixels,
} from "../pdf/standard-signing-set.fixture.ts";

export type SignatureDrawing = Awaited<
  ReturnType<typeof standardDrawingFixture>
>;
type Draft = SignatureDrawing["input"]["submissions"][number]["draft"];
type Lease = Parameters<
  Parameters<typeof readStagedStandardSigningPreviewSet>[2]
>[0];

type PreviewInput = {
  drawing: SignatureDrawing;
  consent: CommittedDraftConsent;
  journal: { count: number; head: string };
  snapshot: PreviewSnapshot;
  draft: Draft;
  expiresAt: number;
};

type DisplayOptions = {
  authority: PreviewAuthority;
  draftVersion: object;
  lease: Lease;
  draft: Draft;
};

function presentDraft({
  authority,
  draftVersion,
  lease,
  draft,
}: DisplayOptions) {
  const slots = lease.display.scope();
  requireFixture(slots);
  const controller = new AbortController();
  const reference = randomUUID();
  const job = Object.freeze({
    operation: "preview-fields" as const,
    jobId: reference.replaceAll("-", ""),
    challenge: "2".repeat(64),
    bindingDigest: "3".repeat(64),
    binding: Object.freeze({
      sessionId: authority.sessionId,
      assignmentId: authority.assignmentId,
      reviewRevisionId: authority.reviewRevisionId,
      reviewCommitment: authority.reviewCommitment,
      draftVersion,
    }),
    resultSetDigest: "4".repeat(64),
    slots,
    nextSendSeq: 12,
    nextReceiveSeq: 20,
    generation: Object.freeze({}),
    port: Object.freeze({}),
    pane: Object.freeze({}),
    signal: controller.signal,
    deadline: authority.deadline - 500,
  });
  const view = {
    job,
    authority,
    draftVersion,
    releaseIds: slots.map(({ releaseIds }) => releaseIds),
    pane: job.pane,
    visible: true,
    slot: 0,
    page: 0,
    values: draft.entries.slice(0, 0),
  };
  const display = createDraftDisplay(() => view);
  requireFixture(display.accept(lease.display, job));
  let seq = job.nextReceiveSeq;
  for (const [slot, { facts }] of lease.slots.entries()) {
    for (const [page, checked] of facts.pages.entries()) {
      const fields = new Set(checked.marks.map(({ fieldId }) => fieldId));
      view.slot = slot;
      view.page = page;
      view.values = draft.entries.filter(({ fieldId }) => fields.has(fieldId));
      const request = display.request(slot, page);
      requireFixture(request);
      requireFixture(
        display.receive(
          job.generation,
          job.port,
          {
            ...request,
            type: "presented",
            seq: seq++,
            pixelDigest: checked.pageSha256,
          },
          0,
        ),
      );
    }
  }
  const presentation = readReadyDraftDisplay(display, lease.display);
  requireFixture(presentation && display.isReady());
  return Object.freeze({
    reference,
    display,
    presentation,
    slots,
    retire() {
      controller.abort();
      display.clear();
    },
  });
}

export type SignaturePreview = {
  authority: PreviewAuthority;
  expiresAt: number;
  slots: NonNullable<ReturnType<Lease["display"]["scope"]>>;
  lease: Lease;
  draftVersion: object;
  present: () => ReturnType<typeof presentDraft>;
};

/** Render the committed review with synthetic fixture pixels and private releases. */
export async function withStandardSignaturePreview(
  input: PreviewInput,
  use: (preview: SignaturePreview) => Promise<void>,
) {
  const { drawing, consent, journal, snapshot, draft, expiresAt } = input;
  const deadline = performance.now() + (expiresAt - Date.now());
  const authority: PreviewAuthority = Object.freeze({
    companyId: consent.companyId,
    envelopeId: consent.envelopeId,
    reviewRevisionId: consent.reviewRevisionId,
    reviewCommitment: consent.reviewCommitment,
    role: "signer",
    sessionId: consent.sessionId,
    assignmentId: consent.assignmentId,
    principalId: consent.signerPrincipalId,
    contactVersionId: consent.contactVersionId,
    journalHead: journal.head,
    journalCount: journal.count,
    deadline,
  });
  const editing = createStandardSigningPreviewDraft(authority, snapshot);
  const draftVersion = editing?.replace(draft);
  requireFixture(editing && draftVersion);
  const owner = createPdfDrawingCancellation();
  const runtime = Object.freeze({});
  const live = { authority, runtime, draftVersion };
  const onlySecondDirector =
    drawing.input.submissions[0].draft.recipientId !== consent.assignmentId;
  const options = {
    ...live,
    snapshot,
    owner: owner.signal,
    current: () => live,
    async authorizeRelease(request) {
      const { slot } = drawing.loadPreviewSlot(request.expected.documentSlot);
      return {
        id: randomUUID(),
        request,
        slot,
        sessionId: authority.sessionId,
        assignmentId: authority.assignmentId,
        reviewCommitment: authority.reviewCommitment,
        journalHead: authority.journalHead,
        phase: request.phase,
        scope: request.scope,
        targetDocumentSlot: request.target.documentSlot,
        expiresAt: request.deadline,
      };
    },
    async loadRelease({ slot }) {
      const { frame, key } = drawing.loadPreviewSlot(slot.documentSlot);
      return { frame, key };
    },
    clearance: drawing.clearance.render,
    async render(request) {
      return observe(request, {
        omitSecondDirector: !onlySecondDirector,
        onlySecondDirector,
      }).observation;
    },
    shutdownResource: async () => undefined,
    budget,
    remainingClearanceBytes: 4 * pdfProcessingLimits.bytesPerSet,
    remainingRenderPages: 18,
    remainingPixels: 14 * wholeSetPixels,
    reservedProcessBytes: 128 * 1024 * 1024,
  } satisfies Parameters<typeof stageStandardSigningPreviewSet>[1];
  try {
    const result = await stageStandardSigningPreviewSet(writer, options);
    if (!result.success) {
      process.stderr.write(`Fixture preview failed: ${result.code}.\n`);
      throw new Error("The isolated standard preview fixture failed.");
    }
    let failure: { error: unknown } | undefined;
    const released = await readStagedStandardSigningPreviewSet(
      result,
      live,
      async (lease) => {
        try {
          const slots = lease.display.scope();
          requireFixture(slots);
          await use({
            authority,
            expiresAt: expiresAt - 500,
            slots,
            lease,
            draftVersion,
            present: () =>
              presentDraft({ authority, draftVersion, lease, draft }),
          });
        } catch (error) {
          failure = { error };
        }
      },
    );
    if (failure) throw failure.error;
    requireFixture(released);
  } finally {
    editing.retire();
  }
}
