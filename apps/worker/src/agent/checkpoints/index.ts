import { Buffer } from "node:buffer";
import { isDeepStrictEqual, TextDecoder } from "node:util";
import {
  AgentJournalError,
  type AgentJournalSession,
  type createAgentJournal,
} from "../journal/index.ts";
import { maxPageSize, maxSequence, sessionSchema } from "../journal/schema.ts";
import type { RunInvocationOwnership } from "./invoke.ts";

type InteractiveJournal = NonNullable<ReturnType<typeof createAgentJournal>>;
type Operation = "append" | "confirm" | "prepare" | "read" | "recover";
type Bound<Method> = Method extends (
  session: AgentJournalSession,
  ...args: infer Args
) => infer Result
  ? (...args: Args) => Result
  : never;

export type BoundAgentJournal = {
  [Name in Operation]: Bound<InteractiveJournal[Name]>;
} & { check?: () => void };

type Activity = { signal: AbortSignal; check: () => void };
type Recovery = Awaited<ReturnType<BoundAgentJournal["recover"]>>;
type Reference = Recovery["references"][number];

// T66's internal format stays behind the agent package boundary.
const maxRecords = 128;
const maxRecordBytes = 64 * 1024;
const maxHistoryBytes = 2 * 1024 * 1024;
const deadlineMs = 10_000;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decode(plaintext: Buffer) {
  try {
    return utf8.decode(plaintext);
  } catch {
    throw new AgentJournalError("invalid");
  }
}

function samePrefix(first: Recovery, second: Recovery) {
  return (
    first.committedLastSequence === second.committedLastSequence &&
    isDeepStrictEqual(first.references, second.references)
  );
}

function conflict(): never {
  throw new Error("AGENT_CHECKPOINT_JOURNAL_CONFLICT");
}

async function collect(
  journal: BoundAgentJournal,
  activity: Activity,
  purpose: "checkpoint" | "output",
  nextPlaintextBytes?: number,
) {
  const { signal, check } = activity;
  check();
  const snapshot = await journal.recover(signal, nextPlaintextBytes);
  const references = snapshot.references.filter(
    (reference) => reference.purpose === purpose,
  );
  if (references.length > maxRecords) throw new AgentJournalError("invalid");

  const records: string[] = [];
  let size = 0;
  let index = 0;
  while (index < references.length) {
    const page: Reference[] = [references[index++]];
    while (
      index < references.length &&
      page.length < maxPageSize &&
      references[index].sequence === page[page.length - 1].sequence + 1
    ) {
      page.push(references[index++]);
    }
    check();
    const events = await journal.read(page, signal);
    try {
      for (const { plaintext } of events) {
        check();
        size += plaintext.byteLength;
        if (plaintext.byteLength > maxRecordBytes || size > maxHistoryBytes) {
          throw new AgentJournalError("invalid");
        }
        records.push(decode(plaintext));
      }
    } finally {
      for (const { plaintext } of events) plaintext.fill(0);
    }
  }

  if (references.length > 0) {
    check();
    const final = await journal.recover(signal, nextPlaintextBytes);
    if (!samePrefix(snapshot, final)) conflict();
  }
  check();
  return { snapshot, records, size };
}

export function createCheckpointJournal(
  journal: BoundAgentJournal,
  cancellation: AbortSignal,
  purpose: "checkpoint" | "output" = "checkpoint",
) {
  async function run<Result>(
    work: (activity: Activity) => Promise<Result>,
  ): Promise<Result> {
    const deadline = performance.now() + deadlineMs;
    const timeout = AbortSignal.timeout(deadlineMs);
    const signal = AbortSignal.any([cancellation, timeout]);
    const check = () => {
      if (cancellation.aborted) throw new AgentJournalError("cancelled");
      if (timeout.aborted || performance.now() >= deadline)
        throw new AgentJournalError("timeout");
      journal.check?.();
    };
    check();
    const result = await work({ signal, check });
    check();
    return result;
  }

  return {
    read() {
      return run(async (activity) => {
        const { snapshot, records } = await collect(journal, activity, purpose);
        return { revision: snapshot.committedLastSequence, records };
      });
    },

    append(expectedRevision: number, payload: string) {
      return run(async (activity) => {
        if (
          !Number.isSafeInteger(expectedRevision) ||
          expectedRevision < 0 ||
          expectedRevision >= maxSequence ||
          typeof payload !== "string" ||
          payload.length > maxRecordBytes
        ) {
          throw new AgentJournalError("invalid");
        }
        const size = Buffer.byteLength(payload, "utf8");
        if (size > maxRecordBytes) throw new AgentJournalError("invalid");

        const { signal, check } = activity;
        const current = await collect(journal, activity, purpose, size);
        if (current.snapshot.committedLastSequence !== expectedRevision)
          conflict();
        if (
          current.records.length >= maxRecords ||
          current.size + size > maxHistoryBytes
        ) {
          throw new AgentJournalError("invalid");
        }

        const sequence = expectedRevision + 1;
        const bytes = Buffer.from(payload, "utf8");
        const clear = () => bytes.fill(0);
        let prepared: Awaited<ReturnType<BoundAgentJournal["prepare"]>>;
        try {
          // Encoding replaces lone surrogates. Preserve exact text or refuse it.
          if (decode(bytes) !== payload) throw new AgentJournalError("invalid");
          check();
          signal.addEventListener("abort", clear, { once: true });
          prepared = await journal.prepare(
            { sequence, purpose },
            bytes,
            signal,
          );
        } finally {
          signal.removeEventListener("abort", clear);
          clear();
        }

        check();
        try {
          await journal.append(prepared, signal);
        } catch (error) {
          if (
            !(error instanceof AgentJournalError) ||
            error.code !== "unavailable"
          ) {
            throw error;
          }

          // Resolve an uncertain dispatch against authenticated committed history.
          check();
          const recovered = await journal.recover(signal);
          const committed = recovered.references[expectedRevision];
          check();
          if (committed?.payloadId === prepared.payloadId) {
            await journal.confirm(prepared, signal);
          } else if (samePrefix(current.snapshot, recovered)) {
            check();
            await journal.append(prepared, signal);
          } else {
            conflict();
          }
        }
      });
    },
  };
}

export function createInteractiveCheckpointJournal(
  journal: InteractiveJournal,
  session: AgentJournalSession,
  signal: AbortSignal,
  owner?: RunInvocationOwnership,
) {
  const parsed = sessionSchema.safeParse(session);
  if (!parsed.success || parsed.data.run.kind !== "interactive")
    throw new AgentJournalError("invalid");
  const binding: AgentJournalSession = { ...parsed.data, run: parsed.data.run };
  return createCheckpointJournal(
    {
      append: (prepared, signal) => journal.append(binding, prepared, signal),
      confirm: (prepared, signal) => journal.confirm(binding, prepared, signal),
      prepare: (event, bytes, signal) =>
        journal.prepare(binding, event, bytes, signal, owner),
      read: (references, signal) => journal.read(binding, references, signal),
      recover: (signal, nextPlaintextBytes) =>
        journal.recover(binding, signal, nextPlaintextBytes),
    },
    signal,
  );
}
