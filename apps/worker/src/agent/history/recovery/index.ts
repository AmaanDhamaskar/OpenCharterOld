import {
  closureApprovalInputSchema,
  projectInteractiveAgentHistory,
  type ReadAuthenticatedAssistantOutput,
} from "@opencharter/agent";
import {
  agentRunRequestSchema,
  agentWireLimits,
  encodeAgentRequest,
  matchesAgentBinding,
  parseAgentRequest,
  type AgentWireRequest,
} from "@opencharter/core";
import { isDeepStrictEqual, TextDecoder } from "node:util";
import { z } from "zod";
import type { createAgentJournal } from "../../journal/index.ts";
import {
  manifestSchema,
  maxPageSize,
  pageSchema,
  receiptSchema,
  type AgentJournalReference,
} from "../../journal/schema.ts";
import { outcomeSchema } from "../../resume/history.ts";

type Journal = NonNullable<ReturnType<typeof createAgentJournal>>;
type Bound<Method> = Method extends (
  session: Parameters<Journal["recover"]>[0],
  ...args: infer Args
) => infer Result
  ? (...args: Args) => Result
  : never;

type HistoryJournal = {
  [Operation in "read" | "recover"]: Bound<Journal[Operation]>;
};
type Project = Parameters<typeof projectInteractiveAgentHistory>[0];
type Projection = Awaited<ReturnType<typeof projectInteractiveAgentHistory>>;
type Checkpoint = Project["snapshot"]["checkpoints"][number];

// These are the T60 and T66 limits. T60 also bounds ciphertext while authenticating.
const maxEvents = 256;
const maxRecords = 128;
const maxRecordBytes = 64 * 1024;
const maxHistoryBytes = 2 * 1024 * 1024;
const deadlineMs = 10_000;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const id = receiptSchema.shape.run_id;
const registrationSchema = z.strictObject({
  binding: z.strictObject({
    run: agentRunRequestSchema,
    runId: id,
    requestId: id,
  }),
  originalSessionId: z.uuid().refine((value) => value === value.toLowerCase()),
});
const snapshotSchema = z.strictObject({
  committedLastSequence: z.int().min(0).max(maxEvents),
  runStatus: manifestSchema.shape.run_status,
  references: z.array(pageSchema.element).max(maxEvents),
});
const firstCheckpoint = z.object({
  kind: z.literal("checkpoint"),
  position: z.literal(0),
  parent: z.null(),
  metadata: z.object({ source: z.literal("input"), step: z.literal(-1) }),
  checkpoint: z.object({
    channel_values: z.object({ __start__: z.unknown() }),
  }),
});
const assistantInput = z.strictObject({
  request: z.string().max(agentWireLimits.requestBytes),
  selection: z.unknown(),
  mode: z.enum(["deterministic", "model"]),
});
const replacementRecord = z.strictObject({
  version: z.literal(1),
  rootActionId: id,
  outcome: outcomeSchema,
});

type ReplacementOutput = {
  reference: AgentJournalReference;
  rootActionId: string;
  outcome: z.output<typeof outcomeSchema>;
};

function invalid(): never {
  throw new Error("AGENT_HISTORY_INVALID");
}

function parseSnapshot(value: unknown) {
  const snapshot = snapshotSchema.parse(value);
  const { references, committedLastSequence } = snapshot;
  if (
    references.length !== committedLastSequence ||
    references.some(({ sequence }, index) => sequence !== index + 1) ||
    new Set(references.map(({ payloadId }) => payloadId)).size !==
      references.length
  ) {
    invalid();
  }
  return snapshot;
}

function canonicalJson(text: string): unknown {
  const value: unknown = JSON.parse(text);
  if (JSON.stringify(value) !== text) invalid();
  return value;
}

function reconstruct(first: Checkpoint, binding: AgentWireRequest["binding"]) {
  const { checkpoint } = firstCheckpoint.parse(canonicalJson(first.payload));
  const input = checkpoint.channel_values.__start__;
  if (binding.run.task === "compliance_close") {
    const { request } = closureApprovalInputSchema.parse(input);
    const { displayedObligation, selection } = request;
    const { run } = binding;
    if (
      request.companyId !== run.companyId ||
      request.runId !== binding.runId ||
      request.userId !== run.userId ||
      request.membershipId !== run.membershipId ||
      request.membershipUpdatedAt !== run.membershipUpdatedAt ||
      request.requestId !== binding.requestId ||
      selection.obligationId !== displayedObligation.id
    ) {
      invalid();
    }
    const requestBytes = encodeAgentRequest({
      version: 1,
      binding,
      command: {
        task: "compliance_close",
        obligationId: displayedObligation.id,
        obligationRevision: displayedObligation.revision,
        evidence: selection.evidence,
      },
    });
    if (!requestBytes) invalid();
    return { requestBytes };
  }

  const saved = assistantInput.parse(input);
  if (Buffer.byteLength(saved.request) > agentWireLimits.requestBytes)
    invalid();
  const requestBytes = Buffer.from(saved.request, "utf8");
  try {
    const request = parseAgentRequest(requestBytes);
    if (!request || !matchesAgentBinding(binding, request.binding)) invalid();
    const canonical = encodeAgentRequest(request);
    try {
      if (!canonical || !requestBytes.equals(canonical)) invalid();
    } finally {
      canonical?.fill(0);
    }
    return {
      requestBytes,
      // T104 validates the accepted selection against the exact task and state.
      complianceSelection: (saved.selection ??
        undefined) as Project["complianceSelection"],
    };
  } catch (error) {
    requestBytes.fill(0);
    throw error;
  }
}

function replacementOutputs(
  records: readonly Checkpoint[],
  snapshot: ReturnType<typeof parseSnapshot>,
  projection: Projection,
): ReplacementOutput[] {
  if (records.length === 0) return [];
  if (
    projection.kind !== "closure" ||
    !projection.proposal ||
    !projection.pause ||
    (projection.outcome && projection.outcome.status !== "edited")
  ) {
    invalid();
  }
  const root = projection.proposal.action_id;
  const actions = new Set([root]);
  const decisions = new Set(
    projection.decisionId ? [projection.decisionId] : [],
  );
  const jobs = new Set(projection.outcome ? [projection.outcome.job_id] : []);
  const { runId, run } = projection.request.binding;
  return records.map(({ sequence, payload }) => {
    const { rootActionId, outcome } = replacementRecord.parse(
      canonicalJson(payload),
    );
    if (
      rootActionId !== root ||
      outcome.company_id !== run.companyId ||
      outcome.run_id !== runId ||
      outcome.action_id === outcome.replacement_action_id ||
      actions.has(outcome.action_id) ||
      decisions.has(outcome.decision_id) ||
      jobs.has(outcome.job_id)
    ) {
      invalid();
    }
    actions.add(outcome.action_id);
    decisions.add(outcome.decision_id);
    jobs.add(outcome.job_id);
    return {
      reference: snapshot.references[sequence - 1],
      rootActionId,
      outcome,
    };
  });
}

/** Recover private evidence. The caller verifies the registration and authorizes release. */
export async function recoverInteractiveAgentHistory({
  journal,
  registration,
  signal: cancellation,
}: {
  journal: HistoryJournal;
  registration: Readonly<{
    binding: AgentWireRequest["binding"];
    originalSessionId: string;
  }>;
  signal: AbortSignal;
}) {
  const deadline = performance.now() + deadlineMs;
  const signal = AbortSignal.any([
    cancellation,
    AbortSignal.timeout(deadlineMs),
  ]);
  const check = () => {
    signal.throwIfAborted();
    if (performance.now() >= deadline) invalid();
  };

  try {
    check();
    const { binding, originalSessionId } =
      registrationSchema.parse(registration);
    const { runId, run } = binding;
    if (run.kind !== "interactive") invalid();

    function checkPage(
      expected: readonly AgentJournalReference[],
      events: Awaited<ReturnType<HistoryJournal["read"]>>,
    ) {
      check();
      if (events.length !== expected.length) invalid();
      for (const [index, { receipt, plaintext }] of events.entries()) {
        const reference = expected[index];
        if (
          receipt.company_id !== run.companyId ||
          receipt.run_id !== runId ||
          receipt.actor_id !== run.userId ||
          receipt.sequence !== reference.sequence ||
          receipt.payload_id !== reference.payloadId ||
          receipt.purpose !== reference.purpose ||
          !Buffer.isBuffer(plaintext)
        ) {
          invalid();
        }
      }
    }

    const snapshot = parseSnapshot(await journal.recover(signal));
    check();
    const { committedLastSequence: revision, runStatus, references } = snapshot;
    const checkpoints: Checkpoint[] = [];
    const replacements: Checkpoint[] = [];
    const pending = references.filter(
      ({ purpose }) =>
        purpose === "checkpoint" ||
        (run.task === "compliance_close" && purpose === "output"),
    );
    const count = pending.filter(
      ({ purpose }) => purpose === "checkpoint",
    ).length;
    if (count > maxRecords || pending.length - count > maxRecords) invalid();

    let checkpointBytes = 0;
    let replacementBytes = 0;
    let index = 0;
    while (index < pending.length) {
      const page = [pending[index++]];
      while (
        index < pending.length &&
        page.length < maxPageSize &&
        pending[index].sequence === page[page.length - 1].sequence + 1
      ) {
        page.push(pending[index++]);
      }
      const events = await journal.read(page, signal);
      try {
        checkPage(page, events);
        for (const [index, { plaintext }] of events.entries()) {
          const { sequence, purpose } = page[index];
          const size = plaintext.byteLength;
          if (size === 0 || size > maxRecordBytes) invalid();
          if (purpose === "checkpoint") {
            checkpointBytes += size;
            if (checkpointBytes > maxHistoryBytes) invalid();
            checkpoints.push({ sequence, payload: utf8.decode(plaintext) });
          } else {
            replacementBytes += size;
            if (replacementBytes > maxHistoryBytes) invalid();
            replacements.push({ sequence, payload: utf8.decode(plaintext) });
          }
        }
      } finally {
        for (const { plaintext } of events) plaintext.fill(0);
      }
    }

    const readExternal: ReadAuthenticatedAssistantOutput = async (
      address,
      readSignal,
    ) => {
      check();
      const { reference } = address;
      if (
        address.revision !== revision ||
        !matchesAgentBinding(address.binding, binding) ||
        !isDeepStrictEqual(references[reference.sequence - 1], reference)
      ) {
        invalid();
      }
      const events = await journal.read([reference], readSignal);
      let transferred = false;
      try {
        checkPage([reference], events);
        const { plaintext } = events[0];
        transferred = true;
        return { reference, plaintext };
      } finally {
        // T104 clears the buffer after ownership is transferred.
        if (!transferred) {
          for (const { plaintext } of events) plaintext.fill(0);
        }
      }
    };

    let projection: Projection | undefined;
    let outputs: ReplacementOutput[] = [];
    if (checkpoints.length) {
      const reconstructed = reconstruct(checkpoints[0], binding);
      try {
        projection = await projectInteractiveAgentHistory({
          ...reconstructed,
          snapshot: { revision, checkpoints },
          binding,
          originalSessionId,
          readExternal,
          signal,
        });
        outputs = replacementOutputs(replacements, snapshot, projection);
      } finally {
        reconstructed.requestBytes.fill(0);
      }
    } else if (replacements.length) {
      invalid();
    }

    check();
    const final = parseSnapshot(await journal.recover(signal));
    if (!isDeepStrictEqual(final, snapshot)) invalid();
    check();
    return { revision, runStatus, projection, replacementOutputs: outputs };
  } catch {
    if (cancellation.aborted) throw new Error("AGENT_HISTORY_CANCELLED");
    invalid();
  }
}
