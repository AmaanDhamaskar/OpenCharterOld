import {
  createCheckpointJournal,
  type BoundAgentJournal,
} from "../checkpoints/index.ts";
import type { RunInvocationOwnership } from "../checkpoints/invoke.ts";
import type { createAgentInvocationGuard } from "../invocations/index.ts";
import {
  AgentJournalError,
  createJournalOperations,
  type JournalKeyOptions,
  type PreparedAgentEvent,
} from "./index.ts";
import { manifestPageSchema, preparedSchema, prepareSchema } from "./schema.ts";

type Guard = Pick<
  NonNullable<ReturnType<typeof createAgentInvocationGuard>>,
  "jobJournal"
>;

type LeasedJournalOptions = JournalKeyOptions & {
  companyId: string;
  runId: string;
};

function createLeasedAgentJournal(
  guard: Guard,
  ownership: RunInvocationOwnership,
  { companyId, runId, ...options }: LeasedJournalOptions,
): BoundAgentJournal {
  if (
    !preparedSchema.shape.companyId.safeParse(companyId).success ||
    !preparedSchema.shape.runId.safeParse(runId).success
  ) {
    throw new AgentJournalError("invalid");
  }

  // T102 derives all request authority from this exact ownership object.
  const request = guard.jobJournal(ownership);
  const checkOwnership = () => {
    try {
      request.check();
    } catch {
      throw new AgentJournalError("cancelled");
    }
  };
  const bounded = (signal: AbortSignal) =>
    AbortSignal.any([ownership.signal, signal]);
  const operations = createJournalOperations(
    options,
    async (_input: undefined, activity) => {
      const { signal } = activity;
      const check = () => {
        activity.check();
        checkOwnership();
      };

      async function manifest(after: number, through: number) {
        check();
        const { rows } = await request(
          {
            operation: "manifest",
            args: {
              p_after_sequence: after,
              p_through_sequence: through,
              p_limit: 1,
            },
          },
          signal,
        );
        check();
        const [page] = manifestPageSchema.parse(rows);
        if (
          page.company_id !== companyId ||
          page.run_id !== runId ||
          page.run_status !== "running"
        ) {
          throw new AgentJournalError("unavailable");
        }
        return page;
      }

      // Bind the encryption coordinates before accessing any company key.
      const binding = await manifest(0, 0);
      return {
        companyId,
        runId,
        committedHead: binding.committed_last_sequence,
        check,
        request,
        verifyKeyAccess: async () => {
          await manifest(0, 0);
        },
        async confirmDescriptor(event) {
          const page = await manifest(event.sequence - 1, event.sequence);
          const [entry] = page.entries;
          if (
            entry?.sequence !== event.sequence ||
            entry.payload_id !== event.payloadId ||
            entry.purpose !== event.purpose
          ) {
            throw new AgentJournalError("unavailable");
          }
        },
      };
    },
  );
  if (!operations) throw new AgentJournalError("invalid");

  async function finish<Result>(
    pending: Promise<Result>,
    discard?: (value: Result) => void,
  ) {
    const result = await pending;
    try {
      // Cleanup can cross the deadline before the owner's timer can fire.
      checkOwnership();
      return result;
    } catch (error) {
      discard?.(result);
      throw error;
    }
  }

  return {
    check: checkOwnership,
    append: (prepared, signal) =>
      finish(operations.append(undefined, prepared, bounded(signal))),
    confirm: (prepared, signal) =>
      finish(operations.confirm(undefined, prepared, bounded(signal))),
    prepare: (event, bytes, signal) =>
      finish(operations.prepare(undefined, event, bytes, bounded(signal))),
    read: (references, signal) =>
      finish(
        operations.read(undefined, references, bounded(signal)),
        (events) => {
          for (const { plaintext } of events) plaintext.fill(0);
        },
      ),
    recover: (signal, nextPlaintextBytes) =>
      finish(
        operations.recover(undefined, bounded(signal), nextPlaintextBytes),
      ),
  };
}

function checkAuditPurpose(purpose: string) {
  if (purpose === "checkpoint" || purpose === "output") {
    throw new AgentJournalError("invalid");
  }
}

export function createLeasedCheckpointStorage(
  ...[guard, ownership, options]: Parameters<typeof createLeasedAgentJournal>
) {
  const history = createLeasedAgentJournal(guard, ownership, options);
  const { confirm, read, recover } = history;
  return {
    history: {
      confirm,
      read,
      recover,
      async prepare(
        event: Parameters<BoundAgentJournal["prepare"]>[0],
        bytes: Uint8Array,
        signal: AbortSignal,
      ) {
        const parsed = prepareSchema.safeParse(event);
        if (!parsed.success) throw new AgentJournalError("invalid");
        checkAuditPurpose(parsed.data.purpose);
        return history.prepare(parsed.data, bytes, signal);
      },
      async append(event: PreparedAgentEvent, signal: AbortSignal) {
        const parsed = preparedSchema.safeParse(event);
        if (!parsed.success) throw new AgentJournalError("invalid");
        checkAuditPurpose(parsed.data.purpose);
        return history.append(parsed.data, signal);
      },
    },
    journal: createCheckpointJournal(history, ownership.signal),
    outputJournal: createCheckpointJournal(history, ownership.signal, "output"),
  };
}
