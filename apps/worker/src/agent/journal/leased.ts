import type { BoundAgentJournal } from "../checkpoints/index.ts";
import type { RunInvocationOwnership } from "../checkpoints/invoke.ts";
import type { createAgentInvocationGuard } from "../invocations/index.ts";
import {
  AgentJournalError,
  createJournalOperations,
  type JournalKeyOptions,
} from "./index.ts";
import { manifestPageSchema, preparedSchema } from "./schema.ts";

type Guard = Pick<
  NonNullable<ReturnType<typeof createAgentInvocationGuard>>,
  "jobJournal"
>;

type LeasedJournalOptions = JournalKeyOptions & {
  companyId: string;
  runId: string;
};

export function createLeasedAgentJournal(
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
  const bounded = (signal: AbortSignal) =>
    AbortSignal.any([ownership.signal, signal]);
  const operations = createJournalOperations(
    options,
    async (_input: undefined, activity) => {
      const { signal } = activity;
      const check = () => {
        activity.check();
        ownership.signal.throwIfAborted();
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
      await manifest(0, 0);
      return {
        companyId,
        runId,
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

  return {
    append: (prepared, signal) =>
      operations.append(undefined, prepared, bounded(signal)),
    confirm: (prepared, signal) =>
      operations.confirm(undefined, prepared, bounded(signal)),
    prepare: (event, bytes, signal) =>
      operations.prepare(undefined, event, bytes, bounded(signal)),
    read: (references, signal) =>
      operations.read(undefined, references, bounded(signal)),
    recover: (signal, nextPlaintextBytes) =>
      operations.recover(undefined, bounded(signal), nextPlaintextBytes),
  };
}
