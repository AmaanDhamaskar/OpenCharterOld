import {
  deriveAgentRunGrant,
  matchesAgentBinding,
  type AgentWireRequest,
} from "@opencharter/core";
import type { CompanyKeyWrapper } from "@opencharter/signing";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { createSupabaseEquityAuthorizer } from "../../../equity-auth.ts";
import { getVaultSessionTransport } from "../../../vault-auth.ts";
import { claimsSchema } from "../../journal/schema.ts";
import { readComplianceSelection } from "../../readers/compliance/index.ts";
import {
  createComplianceTransport,
  readClaims,
} from "../../readers/compliance/transport.ts";
import type { recoverInteractiveAgentHistory } from "../recovery/index.ts";
import { verifyHistoryLedger } from "./ledger.ts";
import { verifyHistoryVault } from "./vault.ts";

type History = Awaited<ReturnType<typeof recoverInteractiveAgentHistory>>;
type CheckInput = Readonly<{
  registration: Readonly<{
    binding: AgentWireRequest["binding"];
    originalSessionId: string;
  }>;
  viewer: Readonly<{ sessionId: string; accessToken: string }>;
  projection: History["projection"];
  signal: AbortSignal;
}>;

const deadlineMs = 25_000;
const viewerSchema = z.strictObject({
  sessionId: claimsSchema.shape.session_id,
  accessToken: z.string().min(1).max(8192),
});
const financingModule = new URL(
  "../../../../../web/lib/equity/simulator-question.ts",
  import.meta.url,
);

type FinancingModule = {
  interpretFinancingQuestion(question: string): Promise<unknown>;
};

async function checkFinancingDraft(
  question: string,
  proposal: unknown,
  signal: AbortSignal,
) {
  const offline: FinancingModule = await import(financingModule.href);
  signal.throwIfAborted();
  const expected = await offline.interpretFinancingQuestion(question);
  signal.throwIfAborted();
  return isDeepStrictEqual(expected, { status: "proposal", proposal });
}

/** The caller owns T105 registration, history head, settlement and audit checks. */
export function createAssistantHistoryResourceCheck({
  env,
  companyKeys,
}: {
  env: NodeJS.ProcessEnv;
  companyKeys?: Pick<CompanyKeyWrapper, "unwrapCompanyKey">;
}) {
  const authorize = createSupabaseEquityAuthorizer(env, "agent");
  const transport = getVaultSessionTransport(env, "agent");
  const compliance = createComplianceTransport(env);
  if (!authorize || !transport || !compliance) return null;

  return async function checkAssistantHistory(input: CheckInput) {
    const deadline = performance.now() + deadlineMs;
    const signal = AbortSignal.any([
      input.signal,
      AbortSignal.timeout(deadlineMs),
    ]);
    try {
      signal.throwIfAborted();
      const { registration, projection } = input;
      if (
        projection?.kind !== "assistant" ||
        !matchesAgentBinding(
          registration.binding,
          projection.request.binding,
        ) ||
        !claimsSchema.shape.session_id.safeParse(registration.originalSessionId)
          .success
      ) {
        return false;
      }

      const { run } = registration.binding;
      const { command } = projection.request;
      const { result, selection } = projection;
      if (
        run.kind !== "interactive" ||
        run.task !== command.task ||
        command.task === "compliance_close" ||
        (command.task === "compliance_obligations") !== (selection !== null) ||
        (result &&
          (!projection.complete ||
            projection.verificationFailure !== null ||
            projection.route?.kind !== "dispatch" ||
            result.kind === "failure" ||
            result.kind === "pending_action"))
      ) {
        return false;
      }

      const { accessToken, sessionId } = viewerSchema.parse(input.viewer);
      const claims = claimsSchema.parse(readClaims(accessToken));
      if (claims.sub !== run.userId || claims.session_id !== sessionId)
        return false;
      const expiry = claims.exp * 1000;
      const { companyId, userId } = run;
      const check = (bounded = signal) => {
        bounded.throwIfAborted();
        if (expiry <= Date.now() || performance.now() >= deadline)
          throw new Error();
      };
      const reauthorize = async (bounded: AbortSignal) => {
        check(bounded);
        const current = await authorize(
          { company_id: companyId, actor_id: userId },
          accessToken,
          bounded,
        );
        check(bounded);
        if (current.status !== 200) throw new Error();
        const { grant: membership } = current;
        const [seconds, fraction = ""] = membership.membership_updated_at
          .slice(0, -6)
          .split(".");
        const grant = deriveAgentRunGrant(
          {
            companyId,
            userId,
            access: "membership",
            membership: {
              companyId: membership.company_id,
              userId: membership.actor_id,
              id: membership.membership_id,
              updatedAt: `${seconds}.${fraction.padEnd(6, "0")}Z`,
              role: membership.role,
              workspace_scopes: membership.workspace_scopes,
            },
          },
          run,
        );
        if (!grant) throw new Error();
        return { grant, membership };
      };

      const { grant, membership } = await reauthorize(signal);
      if (command.task === "equity_cap_table") {
        const verified = await verifyHistoryLedger({
          command,
          ledger: result && "ledger" in result ? result.ledger : undefined,
          membership,
          transport,
          expiry,
          reauthorize,
          signal,
        });
        if (!verified) return false;
      }
      if (command.task === "compliance_obligations" && selection) {
        const current = await readComplianceSelection(
          compliance,
          { companyId, accessToken },
          selection,
          signal,
          check,
          reauthorize,
        );
        if (current.kind !== "verified") return false;
        if (
          result?.kind === "obligations_answer" &&
          (current.coverage !== "complete" ||
            !isDeepStrictEqual(
              result.obligations,
              current.facts.map(
                ({ obligationId, revision, status, dueOn, source }) => ({
                  obligationId,
                  revision,
                  status,
                  dueOn,
                  title: source.title,
                }),
              ),
            ))
        ) {
          return false;
        }
      }
      const vault = result && "vault" in result ? result.vault : undefined;
      if (
        vault &&
        (!companyKeys ||
          !(await verifyHistoryVault(
            env,
            grant,
            accessToken,
            companyKeys,
            vault,
            signal,
          )))
      ) {
        return false;
      }
      if (
        command.task === "equity_simulation" &&
        result?.kind === "financing_draft" &&
        !(await checkFinancingDraft(command.question, result.proposal, signal))
      ) {
        return false;
      }

      await reauthorize(signal);
      check();
      return true;
    } catch {
      return false;
    }
  };
}
