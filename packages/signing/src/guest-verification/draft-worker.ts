// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual as same } from "node:util";
import {
  projectBrokerDraft,
  readDraftProjection,
  type DraftProjection,
} from "../draft/presentation-projection.ts";
import {
  isReadyDraftDisplayCurrentAt,
  readReadyDraftDisplay,
} from "../draft/preview-display.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { custodyWindow } from "../guest-redemption/contracts.ts";
import { confirmGuestDraft } from "./confirm-worker.ts";
import { readAssignedPreviewAccess } from "./draft-preview-access.ts";
import {
  loadCheckedDraft,
  type DraftPreviewRenderer,
} from "./draft-worker-preview.ts";
import {
  issuanceConfiguration,
  type DraftIssuanceAdapter,
  type DraftRetirementReason,
  type DraftToken,
  type IssuanceConfiguration,
} from "./field-plan-contracts.ts";
import {
  loadFieldPlanIssuance,
  requireFieldPlan,
} from "./field-plan-issuance.ts";
import {
  sendFieldPlanReply,
  type FieldPlanWriter,
} from "./field-plan-response.ts";
import { unavailable, watchRequest, type Options } from "./response.ts";
import type { SignatureAdapter } from "./signature-transaction.ts";

type Checked = NonNullable<Awaited<ReturnType<typeof loadCheckedDraft>>>;
type ProjectedDisplay = Checked["display"] &
  Readonly<{ project: () => Promise<string | undefined> }>;
type DisplayHandoff = Readonly<{
  takeDisplay: (display: object) => ProjectedDisplay | undefined;
  retire: (reason: DraftRetirementReason) => void;
}>;
type DraftWriter = (
  ...args: [...Parameters<FieldPlanWriter>, handoff: DisplayHandoff]
) => Promise<void>;
type Pending = {
  preview: Checked;
  token: DraftToken;
  displayExpiresAt: number;
  flowId: string;
  access: ReturnType<typeof readAssignedPreviewAccess>;
  display?: object;
  delivered: boolean;
  projection?: DraftProjection;
  consumed?: boolean;
};

/** Private broker for one checked preview and a later affirmative command. */
export function loadGuestDraftWorker(
  configuration: IssuanceConfiguration,
  adapter: DraftIssuanceAdapter,
  renderer: DraftPreviewRenderer,
  signature?: SignatureAdapter,
) {
  const config = issuanceConfiguration.parse(configuration);
  const { companyId, origin, credentialKeyVersion, proofKeyGeneration } =
    config;
  const { draft } = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: proofKeyGeneration,
  }).verifiedFlow(credentialKeyVersion);
  const issuer = loadFieldPlanIssuance(config, adapter);
  const rendering = new Set<string>();
  const displays = new WeakMap<DisplayHandoff, Pending>();

  async function submitDraft(
    input: unknown,
    options: Options,
    tab: AbortSignal,
    write: DraftWriter,
  ) {
    const claimed = draft.claim(input, "submit-draft");
    if (!claimed) return unavailable();
    const { trustedNow, requestExpiresAt, signal } = options;
    const watch = watchRequest(trustedNow, requestExpiresAt, signal);
    let preview: Checked | undefined;
    let delivery: Awaited<ReturnType<typeof issuer.issue>> | undefined;
    let predecessor: string | undefined;
    let retained = false;
    let writing = false;

    try {
      const started = watch.requireLive();
      requireFieldPlan(claimed.origin === origin && !tab.aborted);
      const deadline = Math.min(requestExpiresAt, started + custodyWindow);
      const { flowId, sessionId } = claimed;
      const scope = issuer.select({ flowId, sessionId }, deadline);
      const prior = await issuer.read(scope, watch);
      const token = prior.snapshot.active?.token;
      requireFieldPlan(token?.command === "submit-draft");
      const submission = claimed.authorize(
        prior.snapshot.context,
        token,
        watch.requireLive(),
        { responseExpiresAt: deadline, signal: watch.signal },
      );
      requireFieldPlan(
        submission?.command === "submit-draft" &&
          submission.draft &&
          submission.draftVersion &&
          !rendering.has(token.operationId),
      );
      const submittedVersion = submission.draftVersion;
      const access = readAssignedPreviewAccess(
        prior.snapshot.previewAccess,
        prior.context,
        scope,
      );
      const accessIds = new Set(access.map(({ release }) => release.releaseId));
      predecessor = token.operationId;
      rendering.add(predecessor);
      const result = await loadCheckedDraft(
        renderer,
        prior.context,
        submission.draft,
        submittedVersion,
        submission.reply.requestId,
        Math.min(
          deadline,
          prior.snapshot.deadline,
          prior.context.deadline,
          token.expiresAt,
        ),
        trustedNow,
        watch.signal,
        tab,
      );
      requireFieldPlan(result);
      const checked = result;
      preview = checked;
      const release = watchRequest(
        trustedNow,
        checked.expiresAt,
        AbortSignal.any([watch.signal, checked.signal]),
      );

      try {
        function requireLive(expiresAt = checked.expiresAt) {
          checked.requireLive();
          return release.requireLive(expiresAt);
        }
        const guard = Object.freeze({ signal: release.signal, requireLive });
        const fresh = await issuer.read(scope, guard);
        requireFieldPlan(
          fresh.snapshot.scopeDigest === prior.snapshot.scopeDigest &&
            same(fresh.snapshot.active, prior.snapshot.active) &&
            same(fresh.snapshot.transition, prior.snapshot.transition),
        );
        function checkedContext(read: typeof fresh) {
          requireFieldPlan(
            same(
              readAssignedPreviewAccess(
                read.snapshot.previewAccess,
                read.context,
                scope,
              ),
              access,
            ),
          );
          const draft = checked.readChecked(read.context);
          requireFieldPlan(
            draft.slots.every(({ releaseIds }) =>
              releaseIds.every((id) => !accessIds.has(id)),
            ),
          );
          return read.context.withCheckedDraft(draft);
        }
        const beforeCommit = checkedContext(fresh);
        const staged = await issuer.issue(
          scope,
          fresh,
          submission.reply.requestId,
          guard,
          (frame) => submission.prepareNext(beforeCommit, frame, requireLive()),
          checkedContext,
        );
        delivery = staged;
        const { retire: retireIssuance } = staged;
        const state: Pending = {
          preview: checked,
          token: staged.token,
          displayExpiresAt: staged.expiresAt,
          flowId,
          access,
          delivered: false,
        };
        const handoff: DisplayHandoff = Object.freeze({
          takeDisplay(display: object) {
            const pending = displays.get(handoff);
            if (!pending || pending.display || !display) return undefined;
            try {
              pending.preview.requireLive();
              pending.display = display;
              const { display: checkedDisplay } = pending.preview.display;
              const exchange = Object.freeze({
                flowId,
                requestId: submission.reply.requestId,
                draftVersion: submittedVersion,
                sessionExpiresAt: prior.context.locked.state.session.expiresAt,
                reviewExpiresAt: Date.parse(
                  prior.context.consent.reviewExpiresAt,
                ),
                previewExpiresAt: Math.min(checked.expiresAt, staged.expiresAt),
              });
              return Object.freeze({
                ...pending.preview.display,
                async project() {
                  const body = await projectBrokerDraft(
                    checkedDisplay,
                    exchange,
                    () => requireLive(staged.expiresAt),
                  );
                  const projection = readDraftProjection(body);
                  if (projection) pending.projection = projection;
                  return body;
                },
              });
            } catch {
              return undefined;
            }
          },
          retire(reason) {
            displays.get(handoff)?.preview.retire(reason);
          },
        });
        displays.set(handoff, state);

        function drop() {
          displays.delete(handoff);
          state.display = undefined;
          state.projection = undefined;
          if (!state.consumed) retireIssuance(checked.reason());
        }
        checked.signal.addEventListener("abort", drop, { once: true });
        if (checked.signal.aborted) drop();

        await sendFieldPlanReply(
          { pages: checked.pages, confirmDraftProof: staged.proof },
          {
            expiresAt: staged.expiresAt,
            requireLive: checked.requireLive,
            delivered() {
              checked.delivered();
              staged.delivered();
              state.delivered = true;
              retained = true;
            },
          },
          release,
          (response, writerGuard) => {
            requireLive();
            writing = true;
            return write(
              response,
              Object.freeze({
                signal: writerGuard.signal,
                requireLive() {
                  checked.requireLive();
                  return writerGuard.requireLive();
                },
              }),
              handoff,
            );
          },
        );
      } finally {
        release.dispose();
      }
    } catch {
      // The fixed denial is safe only before the transport writer is used.
    } finally {
      claimed.discard();
      if (predecessor) rendering.delete(predecessor);
      if (!retained) {
        preview?.retire("cancel");
        delivery?.retire();
      }
      watch.dispose();
    }

    if (!writing) return unavailable();
  }

  /** Produce a private verdict for T249 after a separate admitted request. */
  async function confirmDraft(
    input: unknown,
    options: Options,
    handoff: DisplayHandoff,
  ) {
    const claimed = draft.claim(input, "confirm-draft");
    if (!claimed) return undefined;
    if (signature) {
      claimed.discard();
      return undefined;
    }
    const state = displays.get(handoff);
    const { trustedNow, requestExpiresAt, signal } = options;
    const watch = watchRequest(
      trustedNow,
      requestExpiresAt,
      state ? AbortSignal.any([signal, state.preview.signal]) : signal,
    );

    try {
      const started = watch.requireLive();
      requireFieldPlan(
        state?.delivered &&
          state.display &&
          claimed.origin === origin &&
          claimed.flowId === state.flowId,
      );
      const { preview, token, display } = state;
      const { flowId, sessionId } = claimed;
      requireFieldPlan(sessionId === preview.display.authority.sessionId);
      preview.requireLive();
      const { display: checkedDisplay } = preview.display;
      const evidence = readReadyDraftDisplay(display, checkedDisplay);
      requireFieldPlan(evidence);
      const deadline = Math.min(
        requestExpiresAt,
        started + custodyWindow,
        preview.expiresAt,
      );
      watch.requireLive(deadline);
      const scope = issuer.select({ flowId, sessionId }, deadline);
      const fresh = await issuer.read(scope, watch).catch(() => undefined);
      if (!fresh || !same(fresh.snapshot.active?.token, token)) {
        preview.retire("revoke");
        return undefined;
      }
      let checked: ReturnType<typeof fresh.context.withCheckedDraft>;
      try {
        requireFieldPlan(
          same(
            readAssignedPreviewAccess(
              fresh.snapshot.previewAccess,
              fresh.context,
              scope,
            ),
            state.access,
          ),
        );
        checked = fresh.context.withCheckedDraft(
          preview.readChecked(fresh.context),
        );
      } catch {
        preview.retire("revoke");
        return undefined;
      }
      const verdict = claimed.authorize(checked, token, watch.requireLive(), {
        responseExpiresAt: deadline,
        signal: watch.signal,
      });
      requireFieldPlan(verdict?.command === "confirm-draft");
      preview.requireLive();
      requireFieldPlan(
        state.delivered &&
          displays.get(handoff) === state &&
          readReadyDraftDisplay(display, checkedDisplay) === evidence &&
          isReadyDraftDisplayCurrentAt(display, evidence, performance.now()),
      );
      watch.requireLive(verdict.deadline);
      state.delivered = false;
      return Object.freeze({ ...verdict, operationId: token.operationId });
    } catch {
      return undefined;
    } finally {
      claimed.discard();
      watch.dispose();
    }
  }

  /** Commit only the separate T270 action tied to the original broker handoff. */
  async function confirmSignature(
    input: unknown,
    options: Options,
    handoff: DisplayHandoff,
  ) {
    const claimed = draft.claim(input, "confirm-draft");
    if (!claimed) return unavailable();
    const state = displays.get(handoff);
    const projection = state?.projection;
    if (!signature || !state?.delivered || !projection) {
      claimed.discard();
      return unavailable();
    }
    return confirmGuestDraft(
      input,
      claimed,
      {
        preview: state.preview,
        token: state.token,
        displayExpiresAt: state.displayExpiresAt,
        access: state.access,
        projection,
        current: () => displays.get(handoff) === state,
        take() {
          requireFieldPlan(state.delivered);
          state.delivered = false;
        },
        committed() {
          state.consumed = true;
        },
      },
      config,
      issuer,
      signature,
      options,
    );
  }

  return Object.freeze({ submitDraft, confirmDraft, confirmSignature });
}
