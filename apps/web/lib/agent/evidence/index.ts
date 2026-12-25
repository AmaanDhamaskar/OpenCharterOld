import "server-only";

import {
  encodeAgentFrame,
  matchesAgentBinding,
  workspaceScopeSchema,
  type AgentWireRequest,
} from "@opencharter/core";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { ObligationError } from "../../compliance/access.ts";
import { EquityLedgerReadError } from "../../equity/ledger-read.ts";
import { interpretFinancingQuestion } from "../../equity/simulator-question.ts";
import { VaultError } from "../../vault/index.ts";
import {
  closureAuthority,
  consumeClosureConfirmation,
} from "../closure-confirmation.ts";
import {
  AgentRunError,
  openAgentRunSession,
  readAgentRunGrant,
  registerInteractiveAgentRun,
  validateAgentRunRequest,
  withAgentRunDeadline,
} from "../run/index.ts";
import type { RunActivity } from "../run/transport.ts";
import {
  readExactObligation,
  verifyObligations,
  verifyPendingAction,
} from "./compliance.ts";
import {
  complianceSelectionSchema,
  id,
  utcMicros,
  type Command,
  type Result,
} from "./contracts.ts";
import { readSelectedLedger, verifyLedger } from "./ledger.ts";
import { readSelectedVersion, verifyVault } from "./vault.ts";

const submission = z.strictObject({
  workspace: workspaceScopeSchema,
  command: z.custom<Command>(
    (value) => typeof value === "object" && value !== null,
  ),
  complianceSelection: complianceSelectionSchema.optional(),
  closureConfirmation: id.optional(),
});

function denied(error: unknown) {
  return (
    (error instanceof AgentRunError ||
      error instanceof ObligationError ||
      error instanceof EquityLedgerReadError ||
      error instanceof VaultError) &&
    ["unauthenticated", "forbidden", "not_found", "changed"].includes(
      error.code,
    )
  );
}

/** Verify the explicit command before T82 registration. */
export function authorizeAssistantSelection(
  input: unknown,
  cancellation: AbortSignal,
) {
  return withAgentRunDeadline(cancellation, async (activity) => {
    const submitted = submission.safeParse(structuredClone(input));
    if (!submitted.success) throw new AgentRunError("invalid_request");
    const { workspace, complianceSelection, closureConfirmation } =
      submitted.data;
    const { task } = submitted.data.command;
    if (
      (task === "compliance_obligations") !==
        (complianceSelection !== undefined) ||
      (task !== "compliance_close" && closureConfirmation !== undefined)
    ) {
      throw new AgentRunError("invalid_request");
    }

    const session = await openAgentRunSession(activity);
    const { companyId, userId, bearer } = session;
    const run = await readAgentRunGrant(
      session,
      workspace,
      task,
      activity,
    );
    // The temporary IDs exercise T39's command schema before any registration.
    const { command } = validateAgentRunRequest({
      version: 1,
      binding: { runId: companyId, requestId: companyId, run },
      command: submitted.data.command,
    });

    function controls(signal: AbortSignal) {
      return { companyId, userId, bearer, signal };
    }

    async function confirmGrant(currentActivity: RunActivity) {
      const current = await openAgentRunSession(currentActivity);
      if (
        current.companyId !== companyId ||
        current.userId !== userId ||
        current.bearer !== bearer ||
        current.expiry !== session.expiry ||
        current.url !== session.url ||
        current.key !== session.key
      ) {
        throw new AgentRunError("forbidden");
      }
      const grant = await readAgentRunGrant(
        current,
        workspace,
        command.task,
        currentActivity,
      );
      if (!isDeepStrictEqual(grant, run)) throw new AgentRunError("forbidden");
    }

    try {
      if (command.task === "equity_cap_table") {
        await readSelectedLedger(run, command, bearer, activity.signal);
      }
      if (complianceSelection?.kind === "exact") {
        await readExactObligation(
          complianceSelection,
          controls(activity.signal),
        );
      }
      if (command.task === "compliance_close") {
        consumeClosureConfirmation(
          closureConfirmation,
          command,
          closureAuthority(run, bearer),
        );
        await readExactObligation(
          {
            kind: "exact",
            obligationId: command.obligationId,
            revision: command.obligationRevision,
            status: "open",
          },
          controls(activity.signal),
        );
        const resolved = await readSelectedVersion(
          run,
          {
            documentId: command.evidence.document_id,
            versionId: command.evidence.document_version_id,
          },
          bearer,
          activity.signal,
        );
        if (!resolved) throw new AgentRunError("forbidden");
      }
      await confirmGrant(activity);
    } catch (error) {
      if (denied(error)) throw new AgentRunError("forbidden");
      throw error;
    }

    async function verify(
      request: AgentWireRequest,
      result: Result,
      finalActivity: RunActivity,
    ) {
      const { signal } = finalActivity;
      switch (result.kind) {
        case "ledger_answer":
        case "record_draft":
          if (result.ledger && command.task === "equity_cap_table") {
            return verifyLedger(run, command, result.ledger, bearer, signal);
          }
          return (
            result.kind === "record_draft" &&
            result.vault !== null &&
            verifyVault(run, result.vault, bearer, signal)
          );
        case "vault_answer":
          return verifyVault(run, result.vault, bearer, signal);
        case "incomplete":
          return (
            !result.vault || verifyVault(run, result.vault, bearer, signal)
          );
        case "obligations_answer":
          return (
            complianceSelection !== undefined &&
            verifyObligations(
              complianceSelection,
              result.obligations,
              controls(signal),
            )
          );
        case "pending_action":
          return verifyPendingAction(
            session,
            request.binding,
            result,
            finalActivity,
          );
        case "financing_draft": {
          if (command.task !== "equity_simulation") return false;
          const draft = await interpretFinancingQuestion(command.question);
          return (
            draft.status === "proposal" &&
            isDeepStrictEqual(draft.proposal, result.proposal)
          );
        }
        case "failure":
          return false;
      }
    }

    return Object.freeze({
      register() {
        return registerInteractiveAgentRun(
          { workspace, command, session, run },
          cancellation,
        );
      },
      get complianceSelection() {
        return structuredClone(complianceSelection);
      },
      /** Attach the exact T82 registration and original verified bearer. */
      bindRegistration(candidate: AgentWireRequest, registeredBearer: string) {
        const request = validateAgentRunRequest(candidate);
        if (
          registeredBearer !== bearer ||
          !matchesAgentBinding(request.binding, { ...request.binding, run }) ||
          !isDeepStrictEqual(request.command, command)
        ) {
          throw new AgentRunError("forbidden");
        }

        return (result: Result, projectorSignal: AbortSignal) =>
          withAgentRunDeadline(
            AbortSignal.any([cancellation, projectorSignal]),
            async (finalActivity) => {
              try {
                if (!encodeAgentFrame(request, 0, { type: "final", result })) {
                  return false;
                }
                await confirmGrant(finalActivity);
                if (!(await verify(request, result, finalActivity)))
                  return false;
                await confirmGrant(finalActivity);
                return (
                  result.kind !== "pending_action" ||
                  utcMicros(result.expiresAt) >
                    utcMicros(new Date().toISOString())
                );
              } catch (error) {
                if (denied(error)) return false;
                throw error;
              }
            },
          );
      },
    });
  });
}
