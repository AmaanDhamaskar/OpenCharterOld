import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import {
  JournalCheckpointSaver,
  type CheckpointJournal,
} from "../../checkpoints/saver.ts";
import {
  runPlainToolWithAgentPrivacy,
  runWithAgentPrivacy,
} from "../../privacy/runtime.ts";
import { detectManualDeadlines } from "../compliance/manual-deadlines.ts";
import { recheckFindingCoordinates } from "../filing/finding-coordinates.ts";
import { detectIntegrity } from "../integrity/detect-integrity.ts";
import {
  chooseExplanation,
  describeNote,
  explanationRequest,
  type SweepExplanationRequest,
} from "./explanation.ts";
import {
  completedSweep,
  dispositionSchema,
  findingReceipt,
  id,
  maxFindings,
  prepareRecoveryOutput,
  sweepBindingSchema,
  sweepGraphData,
  sweepInput,
  sweepState,
  type PlanFact,
  type SweepBinding,
  type SweepNote,
} from "./state.ts";

type Workspace = "equity" | "compliance";
export type SweepCoordinates = NonNullable<
  ReturnType<typeof recheckFindingCoordinates>
>;

/** Each capability is prebound to the exact live job and invocation owner. */
export type SweepAdapters = {
  binding: SweepBinding;
  journal: CheckpointJournal;
  /** Reads and appends authenticated sweep recovery events under T08's output purpose. */
  outputJournal: CheckpointJournal;
  signal: AbortSignal;
  verify(signal: AbortSignal): Promise<void>;
  readCurrent(signal: AbortSignal): Promise<unknown>;
  preview(fact: SweepCoordinates, signal: AbortSignal): Promise<unknown>;
  file(
    fact: SweepCoordinates,
    filingId: string,
    signal: AbortSignal,
  ): Promise<unknown>;
  readReceipt(
    fact: SweepCoordinates,
    filingId: string,
    signal: AbortSignal,
  ): Promise<unknown>;
  explain?(
    request: SweepExplanationRequest,
    signal: AbortSignal,
  ): Promise<unknown>;
};

const equityInput = z.object({
  scope: sweepBindingSchema
    .pick({
      companyId: true,
      userId: true,
      membershipId: true,
      membershipUpdatedAt: true,
    })
    .extend({ revision: z.string() }),
});
const complianceInput = z.object({
  companyId: id,
  occurrences: z.custom<unknown[]>(
    (value) => Array.isArray(value) && value.length <= 5_000,
  ),
});

function rejected(code: "DENIED" | "STALE" | "UNAVAILABLE" = "DENIED"): never {
  throw new Error(`SWEEP_GRAPH_${code}`);
}

function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  return result.success ? result.data : rejected();
}

function digest(parts: readonly unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function operationId(parts: readonly unknown[]) {
  // Use separate namespaces for durable model reservations and T32 filings.
  const hex = digest(parts);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function createSweepGraph(workspace: Workspace, adapters: SweepAdapters) {
  const binding = checked(sweepBindingSchema, adapters.binding);
  if (binding.workspace !== workspace) rejected();
  const { signal } = adapters;
  const saver = new JournalCheckpointSaver(
    binding.runId,
    adapters.journal,
    sweepGraphData,
  );

  async function verify() {
    if (signal.aborted) rejected();
    await runPlainToolWithAgentPrivacy(async () => {
      try {
        await adapters.verify(signal);
      } catch {
        rejected();
      }
    });
    if (signal.aborted) rejected();
  }

  async function readCurrent() {
    await verify();
    const input = await runPlainToolWithAgentPrivacy(async () => {
      try {
        return await adapters.readCurrent(signal);
      } catch {
        return rejected("UNAVAILABLE");
      }
    });
    await verify();

    if (workspace === "compliance") {
      if (checked(complianceInput, input).companyId !== binding.companyId) {
        rejected();
      }
      const findings = detectManualDeadlines(input);
      if (findings.length > maxFindings) rejected("UNAVAILABLE");
      return { input, findings };
    }

    const { scope } = checked(equityInput, input);
    if (
      scope.companyId !== binding.companyId ||
      scope.userId !== binding.userId ||
      scope.membershipId !== binding.membershipId ||
      scope.membershipUpdatedAt !== binding.membershipUpdatedAt
    ) {
      rejected();
    }
    const { findings, truncated } = detectIntegrity(input);
    if (truncated || findings.length > maxFindings) rejected("UNAVAILABLE");
    // T32 has no filing contract for authoritative unsigned findings yet.
    return {
      input,
      findings: findings.filter(
        (finding) => finding.kind !== "instrument_unsigned",
      ),
    };
  }

  type Finding = Awaited<ReturnType<typeof readCurrent>>["findings"][number];

  function explanationKind(finding: Finding): SweepNote["kind"] {
    const kind =
      finding.workspace === "compliance" ? finding.state : finding.kind;
    if (kind === "instrument_unsigned") rejected();
    return kind;
  }

  function material(finding: Finding) {
    return digest([
      finding.factKey,
      finding.workspace === "compliance" ? finding.dueOn : finding.factVersion,
    ]);
  }

  async function current(item: PlanFact) {
    const { input, findings } = await readCurrent();
    const finding = findings.find(({ factKey }) => factKey === item.key);
    if (!finding || material(finding) !== item.material) rejected("STALE");
    const fact = recheckFindingCoordinates(finding, { workspace, input });
    if (!fact) rejected("STALE");
    return { fact, finding };
  }

  async function dispatch<Value>(operation: () => Promise<Value>) {
    const value = await runPlainToolWithAgentPrivacy(async () => {
      try {
        return await operation();
      } catch {
        return rejected("UNAVAILABLE");
      }
    });
    await verify();
    return value;
  }

  async function previewCurrent(item: PlanFact) {
    const { fact, finding } = await current(item);
    const value = await dispatch(() => adapters.preview(fact, signal));
    return { finding, disposition: checked(dispositionSchema, value) };
  }

  async function fileAll(
    plan: readonly PlanFact[],
    notes: readonly (SweepNote | null)[],
  ) {
    const filingIds: string[] = [];
    const currentNotes: (SweepNote | null)[] = [];
    for (const [index, item] of plan.entries()) {
      const { fact, finding } = await current(item);
      const { severity } = finding;
      const filingId = operationId([
        "sweep-filing",
        binding.companyId,
        binding.runId,
        binding.jobId,
        binding.attempt,
        fact,
        severity,
      ]);

      function confirm(value: unknown) {
        const parsed = findingReceipt.safeParse(value);
        if (!parsed.success) rejected("UNAVAILABLE");
        const receipt = parsed.data;
        if (
          receipt.company_id !== binding.companyId ||
          receipt.run_id !== binding.runId ||
          receipt.job_id !== binding.jobId ||
          receipt.attempt !== binding.attempt ||
          receipt.filing_id !== filingId ||
          receipt.workspace !== workspace ||
          receipt.fact_key !== item.key ||
          receipt.severity !== severity ||
          !isDeepStrictEqual(receipt.fact_version, fact.fact_version)
        ) {
          rejected("UNAVAILABLE");
        }
        return receipt;
      }

      async function reload() {
        const next = await current(item);
        if (
          !isDeepStrictEqual(next.fact, fact) ||
          next.finding.severity !== severity
        ) {
          rejected("STALE");
        }
        return next.fact;
      }

      const existing = await dispatch(() =>
        adapters.readReceipt(fact, filingId, signal),
      );
      if (existing === null) {
        const pending = await reload();
        const filed = confirm(
          await dispatch(() => adapters.file(pending, filingId, signal)),
        );
        const committed = await reload();
        const receipt = confirm(
          await dispatch(() =>
            adapters.readReceipt(committed, filingId, signal),
          ),
        );
        if (!isDeepStrictEqual(filed, receipt)) rejected("UNAVAILABLE");
      } else {
        confirm(existing);
      }
      filingIds.push(filingId);
      const note = notes[index];
      const kind = explanationKind(finding);
      const { proposedNextStep } = finding;
      const matches =
        note?.kind === kind && note.proposedNextStep === proposedNextStep;
      const fallback: SweepNote = {
        kind,
        choice: "fallback",
        proposedNextStep,
      };
      currentNotes.push(note && !matches ? fallback : note);
    }
    await verify();
    return { filingIds, notes: currentNotes };
  }

  const graph = new StateGraph({ state: sweepState, input: sweepInput })
    .addNode("detect", async ({ workspace: selected }) => {
      if (selected !== workspace) rejected();
      const { findings } = await readCurrent();
      return {
        plan: findings.map((finding) => ({
          key: finding.factKey,
          material: material(finding),
        })),
      };
    })
    .addNode("dedupe", async ({ plan }) => {
      if (!plan) rejected();
      const preview = [];
      for (const item of plan) {
        const { disposition } = await previewCurrent(item);
        preview.push(disposition);
      }
      return { preview };
    })
    .addNode("explain", async ({ plan, preview }) => {
      if (!plan || preview?.length !== plan.length) rejected();
      const notes: (SweepNote | null)[] = [];
      for (const [index, item] of plan.entries()) {
        if (preview[index] !== "new") {
          notes.push(null);
          continue;
        }
        // T32 owns the disposition and it may have changed since dedupe.
        const { finding, disposition } = await previewCurrent(item);
        if (disposition !== "new") {
          notes.push(null);
          continue;
        }
        const kind = explanationKind(finding);
        const request = explanationRequest(
          operationId(["sweep-explanation", binding.jobId, item.material]),
          kind,
          finding.proposedNextStep,
        );
        const value = await runPlainToolWithAgentPrivacy(async () => {
          try {
            return await adapters.explain?.(request, signal);
          } catch {
            return undefined;
          }
        });
        await verify();
        notes.push(chooseExplanation(kind, request, value));
      }
      return { notes };
    })
    .addNode("file", async ({ plan, notes }) => {
      if (!plan || notes?.length !== plan.length) rejected();
      return fileAll(plan, notes);
    })
    .addEdge(START, "detect")
    .addEdge("detect", "dedupe")
    .addEdge("dedupe", "explain")
    .addEdge("explain", "file")
    .addEdge("file", END)
    .compile({ checkpointer: saver });

  return {
    async run() {
      const options = { ...saver.invocationConfig(), signal };
      const snapshot = await runWithAgentPrivacy(graph, "getState", options);
      const checkpointId: unknown = snapshot.config.configurable?.checkpoint_id;
      let value: unknown;
      if (checkpointId === undefined) {
        const input = JournalCheckpointSaver.snapshotInput(
          { workspace },
          sweepInput,
          sweepGraphData,
          binding.runId,
        );
        value = await runWithAgentPrivacy(graph, "invoke", input, options);
      } else {
        if (typeof checkpointId !== "string") rejected();
        value = snapshot.next.length
          ? await saver.recover(graph, checkpointId, signal)
          : snapshot.values;
      }
      const complete = checked(completedSweep, value);
      if (
        complete.workspace !== workspace ||
        complete.plan.length !== complete.notes.length ||
        complete.plan.length !== complete.preview.length ||
        complete.plan.length !== complete.filingIds.length
      ) {
        rejected();
      }

      // A completed checkpoint might belong to an earlier job attempt. Even
      // pending writes can bypass a node when LangGraph replays its completion.
      // Independently confirm or file under the current lease before returning.
      let { filingIds, notes } = complete;
      if (checkpointId !== undefined) {
        const recovery = new StateGraph({ state: completedSweep })
          .addNode("confirm", async ({ plan, notes }) => {
            const verified = await fileAll(plan, notes);
            const filings = plan.map(({ key }, index) => ({
              factKey: key,
              filingId: verified.filingIds[index],
              note: verified.notes[index],
            }));
            const { outputJournal } = adapters;
            const history = await dispatch(() => outputJournal.read());
            const payload = prepareRecoveryOutput(binding, filings, history);
            if (payload !== null) {
              await verify();
              await dispatch(() =>
                outputJournal.append(history.revision, payload),
              );
            }
            return verified;
          })
          .addEdge(START, "confirm")
          .addEdge("confirm", END)
          .compile();
        ({ filingIds, notes } = await runWithAgentPrivacy(
          recovery,
          "invoke",
          complete,
          { signal },
        ));
      }
      return {
        filings: complete.plan.map(({ key }, index) => ({
          factKey: key,
          filingId: filingIds[index],
          explanation: notes[index] ? describeNote(notes[index]) : null,
        })),
      };
    },
  };
}

export function createComplianceSweepGraph(adapters: SweepAdapters) {
  return createSweepGraph("compliance", adapters);
}

export function createRecordIntegritySweepGraph(adapters: SweepAdapters) {
  return createSweepGraph("equity", adapters);
}
