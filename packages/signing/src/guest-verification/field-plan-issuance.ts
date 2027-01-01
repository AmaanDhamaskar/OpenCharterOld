// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { createDraftProofs } from "../guest-proofs/draft-proofs.ts";
import { readDraftContext } from "../guest-proofs/draft-context.ts";
import { observeAbort, transaction } from "../guest-redemption/contracts.ts";
import {
  issuanceApplied,
  issuanceCommit,
  issuanceSnapshot,
  type DraftGuard,
  type DraftIssuanceAdapter,
  type DraftIssuanceVerdict,
  type DraftReadSelector,
  type DraftRetirementReason,
  type IssuanceConfiguration,
} from "./field-plan-contracts.ts";

type Held = NonNullable<
  ReturnType<ReturnType<typeof createDraftProofs>["preparePlan"]>
>;
type Physical = ReturnType<typeof transaction.parse>;
type Guard = DraftGuard & {
  requireLive: (deadline?: number) => number;
};

export function requireFieldPlan(condition: unknown): asserts condition {
  if (!condition) throw new Error("Guest draft unavailable.");
}

export function loadFieldPlanIssuance(
  config: IssuanceConfiguration,
  adapter: DraftIssuanceAdapter,
) {
  const { loginRole, executionRole, ...settings } = config;

  function select(
    target: Pick<DraftReadSelector, "flowId" | "sessionId">,
    responseExpiresAt: number,
  ): DraftReadSelector {
    return Object.freeze({ ...settings, ...target, responseExpiresAt });
  }

  async function read(selector: DraftReadSelector, guard: Guard) {
    const startedAt = guard.requireLive();
    const snapshot = issuanceSnapshot.parse(
      await observeAbort(adapter.readCurrent(selector, guard), guard.signal),
    );
    const now = guard.requireLive();
    const context = readDraftContext(snapshot.context, now);
    requireFieldPlan(context);
    const { consent, locked, disclosure } = context;
    const { active, transition } = snapshot;
    requireFieldPlan(
      context.checkedAt >= startedAt &&
        locked.checkedAt >= startedAt &&
        locked.state.slot.anchor.origin === selector.origin &&
        consent.companyId === selector.companyId &&
        consent.flowId === selector.flowId &&
        consent.sessionId === selector.sessionId &&
        consent.servicePrincipalId === selector.servicePrincipalId &&
        consent.transaction.loginRole === loginRole &&
        context.workloadExpiresAt === selector.workloadExpiresAt &&
        disclosure.authorityExpiresAt === locked.state.authorityExpiresAt &&
        locked.state.authorityExpiresAt <= selector.workloadExpiresAt &&
        snapshot.deadline <= selector.responseExpiresAt &&
        (active === null) === (transition === null),
    );
    guard.requireLive(
      Math.min(
        snapshot.deadline,
        context.deadline,
        active?.token.expiresAt ?? Infinity,
      ),
    );
    if (active && transition) {
      const { token } = active;
      requireFieldPlan(
        active.draftVersion === (token.checkedDraft?.version ?? null) &&
          (token.command === "confirm-draft") ===
            (token.checkedDraft !== null) &&
          token.expiresAt <= (token.checkedDraft?.expiresAt ?? Infinity) &&
          (token.command === "field-plan") ===
            (transition.predecessorOperationId === null) &&
          transition.predecessorOperationId !== token.operationId &&
          transition.companyId === selector.companyId &&
          transition.flowId === selector.flowId &&
          transition.sessionId === selector.sessionId &&
          transition.servicePrincipalId === selector.servicePrincipalId &&
          transition.executionRole === executionRole &&
          transition.consentReceiptId === consent.receiptId &&
          transition.operationId === token.operationId &&
          transition.requestId === token.requestId &&
          transition.responseExpiresAt === token.responseExpiresAt &&
          same(transition.transaction, token.transaction) &&
          token.transaction.loginRole === loginRole &&
          token.issuedAt <= transition.recordedAt &&
          transition.recordedAt <= context.checkedAt &&
          transition.recordedAt < transition.deadline &&
          transition.deadline <=
            Math.min(
              transition.workloadExpiresAt,
              token.responseExpiresAt,
              token.expiresAt,
            ),
      );
    }
    return { snapshot, context };
  }

  async function issue(
    scope: DraftReadSelector,
    prior: Awaited<ReturnType<typeof read>>,
    requestId: string,
    guard: Guard,
    trustedNow: () => number,
    prepare: (frame: {
      requestId: string;
      operationId: string;
      transaction: Physical;
      responseExpiresAt: number;
    }) => Held | undefined,
    readCheckedContext?: (fresh: Awaited<ReturnType<typeof read>>) => unknown,
  ) {
    const selector = Object.freeze({
      ...scope,
      requestId,
      operationId: randomUUID(),
    });
    const { consent, disclosure } = prior.context;
    const predecessor = prior.snapshot.active?.token;
    let holder: Held | undefined;
    let expected: DraftIssuanceVerdict | undefined;
    let applied = false;
    let applySubmitted = false;
    let commitSubmitted = false;
    let used = false;
    let finished = false;
    let invalid = false;
    let transferred = false;
    let confirmed:
      | {
          source: "original";
          commandTag: "COMMIT";
          readyStatus: "I";
          token: Held["durable"];
        }
      | undefined;

    function invalidate(): never {
      invalid = true;
      holder?.discard();
      throw new Error("Guest draft unavailable.");
    }

    function retire(reason: DraftRetirementReason = "cancel") {
      const commit = confirmed;
      confirmed = undefined;
      holder?.discard();
      if (!commit) return;
      try {
        void holder
          ?.retireCommitted(
            commit,
            reason,
            // A clock rollback cannot invalidate the original issuance time.
            Math.max(trustedNow(), commit.token.issuedAt),
            (request) => adapter.retire(scope, request),
          )
          ?.catch(() => undefined);
      } catch {
        // Retirement is scoped to this operation and has no browser diagnostics.
      }
    }

    try {
      guard.requireLive();
      const work = adapter
        .runIssuance(
          selector,
          async (connection, apply) => {
            try {
              if (used || finished) invalidate();
              used = true;
              guard.requireLive();
              const physical = Object.freeze(transaction.parse(connection));
              requireFieldPlan(
                physical.loginRole === loginRole &&
                  physical.xid !== predecessor?.transaction.xid,
              );
              holder = prepare({
                operationId: selector.operationId,
                requestId: selector.requestId,
                responseExpiresAt: selector.responseExpiresAt,
                transaction: physical,
              });
              requireFieldPlan(holder);
              const { durable: token } = holder;
              const { checkedDraft } = token;
              const command = predecessor?.command ?? "consent";
              const action =
                command === "consent"
                  ? "field-plan"
                  : command === "field-plan"
                    ? "submit-draft"
                    : "confirm-draft";
              requireFieldPlan(
                token.command === action &&
                  command !== "confirm-draft" &&
                  (checkedDraft !== null) === (action === "confirm-draft"),
              );
              guard.requireLive(holder.releaseExpiresAt);
              const binding = {
                verified: true as const,
                operationId: selector.operationId,
                requestId,
                scopeDigest: prior.snapshot.scopeDigest,
                verifiedAt: token.issuedAt,
                transaction: physical,
                executionRole,
                workloadExpiresAt: selector.workloadExpiresAt,
                responseExpiresAt: selector.responseExpiresAt,
                consentOperationId: consent.operationId,
                consentTransaction: Object.freeze({ ...consent.transaction }),
                predecessorOperationId: predecessor?.operationId ?? null,
                token,
              };
              expected = Object.freeze(
                checkedDraft
                  ? {
                      ...binding,
                      action: "confirm-draft",
                      command: "submit-draft",
                      draftVersion: checkedDraft.version,
                      draftExpiresAt: checkedDraft.expiresAt,
                    }
                  : command === "field-plan"
                    ? {
                        ...binding,
                        action: "submit-draft",
                        command,
                        draftVersion: null,
                        draftExpiresAt: null,
                      }
                    : {
                        ...binding,
                        action: "field-plan",
                        command: "consent",
                        draftVersion: null,
                        draftExpiresAt: null,
                      },
              );
              const result = issuanceApplied.parse(
                await apply(expected, () => {
                  if (applySubmitted || finished) invalidate();
                  guard.requireLive();
                  applySubmitted = true;
                }),
              );
              guard.requireLive();
              requireFieldPlan(
                applySubmitted &&
                  result.operationId === selector.operationId &&
                  result.active.draftVersion === expected.draftVersion &&
                  same(result.active.token, token),
              );
              applied = true;
            } catch {
              invalidate();
            }
          },
          Object.freeze({
            ...guard,
            beforeCommit() {
              if (commitSubmitted || finished || invalid || !applied)
                invalidate();
              guard.requireLive();
              commitSubmitted = true;
            },
          }),
        )
        .then((reply) => {
          finished = true;
          const commit = issuanceCommit.parse(reply);
          requireFieldPlan(
            !invalid &&
              commitSubmitted &&
              expected &&
              same(commit.selector, selector) &&
              same(commit.transaction, expected.transaction),
          );
          confirmed = {
            source: commit.source,
            commandTag: commit.commandTag,
            readyStatus: commit.readyStatus,
            token: expected.token,
          };
          if (guard.signal.aborted) retire();
        });
      await observeAbort(work, guard.signal);
      requireFieldPlan(confirmed && expected && holder);

      const fresh = await read(scope, guard);
      const { active, transition } = fresh.snapshot;
      requireFieldPlan(
        active &&
          transition &&
          active.draftVersion === expected.draftVersion &&
          same(active.token, expected.token) &&
          transition.workloadExpiresAt === expected.workloadExpiresAt &&
          transition.predecessorOperationId ===
            expected.predecessorOperationId &&
          same(fresh.context.consent, consent) &&
          same(fresh.context.disclosure, disclosure) &&
          fresh.context.journal.count >= prior.context.journal.count &&
          (fresh.context.journal.count !== prior.context.journal.count ||
            fresh.context.journal.head === prior.context.journal.head),
      );
      const now = guard.requireLive();
      const presentation = holder.takeTransient(
        confirmed,
        readCheckedContext ? readCheckedContext(fresh) : fresh.snapshot.context,
        now,
      );
      requireFieldPlan(presentation);
      const expiresAt = Math.min(
        holder.releaseExpiresAt,
        fresh.snapshot.deadline,
        fresh.context.deadline,
        transition.deadline,
      );
      guard.requireLive(expiresAt);
      transferred = true;
      return {
        proof: presentation.proof,
        token: expected.token,
        expiresAt,
        retire,
        delivered() {
          if (expected?.action !== "confirm-draft") confirmed = undefined;
        },
      };
    } finally {
      holder?.discard();
      if (!transferred) retire();
    }
  }

  return { select, read, issue };
}
