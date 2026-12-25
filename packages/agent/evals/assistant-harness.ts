import {
  readAgentStream,
  type AgentRunGrant,
  type AgentWireEvent,
} from "@opencharter/core";
import { expect } from "vitest";
import { verifyAssistantResult } from "../../../apps/worker/src/agent/assistant/verify-result.ts";
import { createAssistantGraph } from "../src/assistant/graph.ts";
import { type fixture, id } from "../src/assistant/skills/fixtures.ts";
import { JournalCheckpointSaver } from "../src/checkpoints/saver.ts";
import { runWithAgentPrivacy } from "../src/privacy/runtime.ts";

type Options = Parameters<typeof createAssistantGraph>[0];
type Input = ReturnType<typeof fixture>;
type GraphReaders = NonNullable<ReturnType<Options["createReaders"]>>;
type WorkerReaders = NonNullable<
  ReturnType<Parameters<typeof verifyAssistantResult>[4]>
>;
type Readers = Pick<GraphReaders, "vaultReaders"> &
  Partial<Omit<WorkerReaders, "vaultReaders">>;

export function memoryJournal() {
  const records: string[] = [];
  return {
    records,
    async read() {
      return { revision: records.length, records: [...records] };
    },
    async append(revision: number, payload: string) {
      if (revision !== records.length) throw new Error("Journal conflict");
      records.push(payload);
    },
  };
}

export async function runAssistant(
  input: Input,
  readers: Readers,
  model?: Options["model"],
) {
  const accessChecks: { binding: unknown; grant: AgentRunGrant }[] = [];
  const outputReads: unknown[] = [];
  const effects: string[] = [];
  const journal = memoryJournal();
  const output = new Map<string, Uint8Array>();
  const location = { sequence: 1, payloadId: id(90) };
  const graph = createAssistantGraph({
    ...input,
    model,
    async checkAccess(binding, grant) {
      accessChecks.push({ binding, grant });
      return true;
    },
    createReaders: () => readers,
    async interpretFinancingOffline() {
      effects.push("unexpected-draft");
      return undefined;
    },
    verifyResult: (plan, grant, event, signal) =>
      verifyAssistantResult(plan, grant, event, signal, () => ({
        readLedger: readers.readLedger ?? null,
        // The graph validates untrusted fixture receipts before rechecking them.
        vaultReaders: (readers.vaultReaders ??
          null) as WorkerReaders["vaultReaders"],
        readObligations:
          readers.readObligations ??
          (async () => {
            effects.push("unexpected-obligation-read");
            return { kind: "gap", reason: "denied" };
          }),
      })),
    outputStore: {
      async write(address, frame) {
        output.set(JSON.stringify(address), frame.slice());
        return location;
      },
      async read(address, storedLocation) {
        outputReads.push(storedLocation);
        return output.get(JSON.stringify(address))?.slice();
      },
    },
  });
  if (!graph) throw new Error("Assistant graph did not register");

  const chunks: Uint8Array[] = [];
  const { binding } = input.request;
  await graph.stream(
    async ({ data, input, inputSchema, compile, complete, signal }) => {
      const saver = new JournalCheckpointSaver(binding.runId, journal, data);
      const graph = compile(saver, {
        binding,
        signal,
        async verify() {
          signal.throwIfAborted();
        },
      });
      const initial = JournalCheckpointSaver.snapshotInput(
        input,
        inputSchema,
        data,
        binding.runId,
      );
      const state = await runWithAgentPrivacy(graph, "invoke", initial, {
        ...saver.invocationConfig(),
        signal,
      });
      await complete(state);
    },
    new AbortController().signal,
    (chunk) => chunks.push(chunk),
  );

  const events: AgentWireEvent[] = [];
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  for await (const event of readAgentStream(stream, input.request)) {
    events.push(event);
  }
  const final = events.at(-1);
  if (final?.type !== "final" || !accessChecks.length) {
    throw new Error("Assistant evaluation did not complete");
  }
  const firstGrant = accessChecks[0].grant;
  for (const { binding, grant } of accessChecks) {
    expect(binding).toEqual(input.request.binding);
    expect(grant).toEqual(input.grant);
    expect(Object.isFrozen(grant)).toBe(true);
    expect(Object.isFrozen(grant.tools)).toBe(true);
    expect(grant).toBe(firstGrant);
  }
  for (const observedLocation of outputReads) {
    expect(observedLocation).toEqual(location);
  }
  return {
    result: final.result,
    effects,
    grants: [firstGrant],
    records: journal.records,
  };
}
