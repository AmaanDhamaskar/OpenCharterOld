import type { AgentRunRequest } from "@opencharter/core";
import type { CompanyKeyWrapper } from "@opencharter/signing";
import { isDeepStrictEqual } from "node:util";
import {
  createAgentJournal,
  type AgentJournalSession,
} from "../journal/index.ts";
import {
  AgentHistoryAccessError,
  createAgentHistoryAccess,
} from "./access/index.ts";
import { verifyClosureHistoryReceipts } from "./actions/index.ts";
import { projectHistory } from "./projection.ts";
import { recoverInteractiveAgentHistory } from "./recovery/index.ts";
import { createAssistantHistoryResourceCheck } from "./resources/index.ts";

export { AgentHistoryAccessError } from "./access/index.ts";

const deadlineMs = 90_000;

type HistoryRequest = Readonly<{
  selection: Readonly<{ run: AgentRunRequest; runId: string }>;
  accessToken: string;
  signal: AbortSignal;
}>;

/** Provide a private history read with the deployment's commit-only gateway. */
export function createWorkerAgentHistory({
  env,
  companyKeys,
}: {
  env: NodeJS.ProcessEnv;
  companyKeys: CompanyKeyWrapper;
}) {
  const access = createAgentHistoryAccess(env);
  const journal = createAgentJournal({ env, companyKeys });
  const checkResources = createAssistantHistoryResourceCheck({
    env,
    companyKeys,
  });
  if (!access || !journal || !checkResources) return null;

  return async function readHistory({
    selection,
    accessToken,
    signal: cancellation,
  }: HistoryRequest) {
    const deadline = performance.now() + deadlineMs;
    const signal = AbortSignal.any([
      cancellation,
      AbortSignal.timeout(deadlineMs),
    ]);
    const check = (expiresAt?: number) => {
      signal.throwIfAborted();
      if (performance.now() >= deadline) throw new Error();
      if (expiresAt !== undefined && Date.now() >= expiresAt) {
        throw new AgentHistoryAccessError("denied");
      }
    };

    try {
      check();
      const authority = await access.verify(selection, accessToken, signal);
      const { registration, viewerClaims, readReceipts } = authority;
      const expiresAt = viewerClaims.exp * 1000;
      check(expiresAt);
      const { run, runId } = registration.binding;
      if (run.kind !== "interactive") {
        throw new AgentHistoryAccessError("denied");
      }

      const session: AgentJournalSession = { run, runId, accessToken };
      const viewer = { accessToken, sessionId: viewerClaims.session_id };
      // Only T120's read operations are available to recovery. There is no
      // ownership capability to use the journal key initializer.
      let pinned: Awaited<ReturnType<typeof journal.recover>> | undefined;
      const recovery = await recoverInteractiveAgentHistory({
        registration,
        signal,
        journal: {
          read: (references, bounded) =>
            journal.read(session, references, bounded),
          async recover(bounded) {
            const snapshot = await journal.recover(session, bounded);
            pinned = snapshot;
            return snapshot;
          },
        },
      });

      const verifyResources = async () => {
        check(expiresAt);
        if (run.task === "compliance_close") {
          return verifyClosureHistoryReceipts({
            recovery,
            registration,
            viewerClaims,
            readReceipts,
            signal,
          });
        }
        const { projection } = recovery;
        if (
          projection &&
          !(await checkResources({ registration, viewer, projection, signal }))
        ) {
          throw new AgentHistoryAccessError("denied");
        }
        return undefined;
      };

      const actions = await verifyResources();
      check(expiresAt);
      const history = projectHistory(registration.binding, recovery, actions);
      await authority.auditRead(recovery.revision, signal);
      const current = await journal.recover(session, signal);
      if (!isDeepStrictEqual(current, pinned)) throw new Error();

      await authority.recheck(signal);
      const currentActions = await verifyResources();
      if (!isDeepStrictEqual(currentActions, actions)) throw new Error();

      // The scoped manifest confirms the live grant and committed head at the
      // recovered cursor without reopening the authenticated journal prefix.
      const status = await journal.readRecoveryStatus(
        session,
        recovery.revision,
        signal,
      );
      if (status !== recovery.runStatus) throw new Error();
      check(expiresAt);
      return history;
    } catch (error) {
      if (cancellation.aborted) throw new AgentHistoryAccessError("cancelled");
      if (signal.aborted || performance.now() >= deadline) {
        throw new AgentHistoryAccessError("unavailable");
      }
      if (error instanceof AgentHistoryAccessError) throw error;
      throw new AgentHistoryAccessError("unavailable");
    }
  };
}
