// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual as same } from "node:util";
import type { DraftContext } from "../guest-proofs/draft-context.ts";
import { createPdfDrawingCancellation } from "../pdf/job-cancellation.ts";
import {
  createStandardSigningPreviewDraft,
  type PreviewAuthority,
} from "../pdf/standard-signing-preview-authority.ts";
import {
  readPreviewSubmissionLease,
  readStagedStandardSigningPreviewSet,
  stageStandardSigningPreviewSet,
} from "../pdf/standard-signing-preview-set.ts";
import { recordData } from "../sealed/browser-data.ts";
import type { DraftRetirementReason } from "./field-plan-contracts.ts";
import { requireFieldPlan } from "./field-plan-issuance.ts";

type PreviewOptions = Parameters<typeof stageStandardSigningPreviewSet>[1];
type Lease = Parameters<
  Parameters<typeof readStagedStandardSigningPreviewSet>[2]
>[0];
type Draft = NonNullable<ReturnType<DraftContext["readValues"]>>;
type Job = Readonly<{
  requestId: string;
  version: string;
  authority: PreviewAuthority;
  draftVersion: object;
  signal: AbortSignal;
}>;

export type DraftPreviewRenderer = Readonly<
  Pick<
    PreviewOptions,
    | "budget"
    | "remainingClearanceBytes"
    | "remainingRenderPages"
    | "remainingPixels"
    | "reservedProcessBytes"
    | "loadRelease"
    | "clearance"
    | "render"
    | "shutdownResource"
  > & {
    writer: Parameters<typeof stageStandardSigningPreviewSet>[0];
    isCurrent: (job: Job) => boolean;
    authorizeRelease: (
      job: Job,
      request: Parameters<PreviewOptions["authorizeRelease"]>[0],
    ) => Promise<unknown>;
  }
>;

/** Own the real T238 consume callback until this exact draft retires. */
export async function loadCheckedDraft(
  renderer: DraftPreviewRenderer,
  context: DraftContext,
  draft: Draft,
  version: string,
  requestId: string,
  expiresBy: number,
  trustedNow: () => number,
  request: AbortSignal,
  tab: AbortSignal,
) {
  const startedAt = performance.now();
  const budget = expiresBy - trustedNow();
  const { consent, journal, previewSnapshot } = context;
  const authority: PreviewAuthority = Object.freeze({
    role: "signer",
    companyId: consent.companyId,
    envelopeId: consent.envelopeId,
    sessionId: consent.sessionId,
    assignmentId: consent.assignmentId,
    principalId: consent.signerPrincipalId,
    contactVersionId: consent.contactVersionId,
    reviewRevisionId: consent.reviewRevisionId,
    reviewCommitment: consent.reviewCommitment,
    journalCount: journal.count,
    journalHead: journal.head,
    deadline: startedAt + budget,
  });
  const editing = createStandardSigningPreviewDraft(authority, previewSnapshot);
  const draftVersion = editing?.replace(draft);
  requireFieldPlan(editing && draftVersion);
  const owner = createPdfDrawingCancellation();
  const lifetime = new AbortController();
  const job: Job = Object.freeze({
    requestId,
    version,
    authority,
    draftVersion,
    signal: lifetime.signal,
  });
  const live = Object.freeze({ authority, draftVersion, runtime: job });
  let expiry = expiresBy;
  let receiptDeadline = authority.deadline;
  let reason: DraftRetirementReason | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function retire(why: DraftRetirementReason) {
    if (reason) return;
    reason = why;
    clearTimeout(timer);
    request.removeEventListener("abort", cancel);
    tab.removeEventListener("abort", cancel);
    owner.revoke();
    editing?.retire();
    lifetime.abort();
  }

  function cancel() {
    retire("cancel");
  }

  function current() {
    if (lifetime.signal.aborted) return undefined;
    if (
      trustedNow() < expiry &&
      renderer.isCurrent(job) === true &&
      performance.now() < receiptDeadline
    ) {
      return live;
    }
    retire("revoke");
  }

  request.addEventListener("abort", cancel, { once: true });
  tab.addEventListener("abort", cancel, { once: true });
  if (request.aborted || tab.aborted) cancel();

  function held(lease: Lease) {
    const registered = readPreviewSubmissionLease(lease);
    requireFieldPlan(
      registered?.authority === authority &&
        registered.draftVersion === draftVersion,
    );
    const checked = registered;
    // Sample trusted epoch time before the monotonic clock. Rounding down
    // cannot extend the budget beyond an observed lease or release.
    const at = trustedNow();
    const tick = performance.now();
    expiry = Math.min(expiresBy, at + Math.floor(receiptDeadline - tick));
    requireFieldPlan(
      expiry > at && checked.isLiveAt(expiry - 1, tick + expiry - at - 1),
    );
    timer = setTimeout(cancel, expiry - at);
    timer.unref();

    const descriptor = Object.freeze({
      version,
      sessionId: authority.sessionId,
      assignmentId: authority.assignmentId,
      reviewRevisionId: authority.reviewRevisionId,
      reviewCommitment: authority.reviewCommitment,
      expiresAt: expiry,
      journal: Object.freeze({ ...journal }),
      values: Object.freeze(draft.entries.map(({ value }) => value)),
      slots: checked.scope,
    });

    function requireLive() {
      const now = trustedNow();
      const live =
        now < expiry &&
        readPreviewSubmissionLease(lease) === checked &&
        checked.isLiveAt(now, performance.now());
      if (!live) retire("revoke");
      requireFieldPlan(live);
    }

    return Object.freeze({
      expiresAt: expiry,
      lease,
      pages: Object.freeze(
        checked.scope.map(({ pageDigests }) => pageDigests.length),
      ),
      signal: lifetime.signal,
      reason: () => reason,
      retire,
      requireLive,
      display: Object.freeze({
        authority,
        draftVersion,
        display: lease.display,
        signal: lease.retirementSignal,
        slots: Object.freeze(lease.slots.map(({ transferPdf }) => transferPdf)),
      }),
      readChecked(fresh: DraftContext) {
        requireLive();
        requireFieldPlan(
          same(fresh.consent, consent) &&
            same(fresh.disclosure, context.disclosure) &&
            same(fresh.locked.state, context.locked.state) &&
            same(fresh.locked.durable, context.locked.durable) &&
            same(fresh.journal, journal) &&
            fresh.checkedAt >= context.checkedAt &&
            descriptor.expiresAt <= fresh.deadline,
        );
        return descriptor;
      },
      delivered() {
        requireLive();
        request.removeEventListener("abort", cancel);
      },
    });
  }

  type Checked = ReturnType<typeof held>;

  return new Promise<Checked | undefined>((resolve) => {
    async function run() {
      try {
        const { writer } = renderer;
        const options: PreviewOptions = {
          ...renderer,
          ...live,
          snapshot: previewSnapshot,
          owner: owner.signal,
          current,
          async authorizeRelease(release) {
            const raw = await renderer.authorizeRelease(job, release);
            const receipt = recordData(raw, 11);
            requireFieldPlan(typeof receipt.expiresAt === "number");
            receiptDeadline = Math.min(receiptDeadline, receipt.expiresAt);
            return Object.freeze(receipt);
          },
        };
        const result = await stageStandardSigningPreviewSet(writer, options);
        if (!result.success) return;

        await readStagedStandardSigningPreviewSet(result, live, (lease) => {
          const checked = held(lease);
          return new Promise<void>((finish) => {
            const close = () => {
              retire("revoke");
              finish();
            };
            if (lease.retirementSignal.aborted) {
              close();
              return;
            }
            lease.retirementSignal.addEventListener("abort", close, {
              once: true,
            });
            resolve(checked);
          });
        });
      } catch {
        // The broker only returns the fixed private denial.
      } finally {
        retire("revoke");
        resolve(undefined);
      }
    }

    void run();
  });
}
