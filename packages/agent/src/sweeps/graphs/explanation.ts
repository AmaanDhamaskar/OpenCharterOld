import type { AgentRunRequest } from "@opencharter/core";
import { z } from "zod";
import type { explanationKind, SweepNote } from "./state.ts";

const descriptions = {
  approaching: [
    "The recorded manual deadline is approaching.",
    "The open manual obligation is within the configured reminder window.",
  ],
  due_today: [
    "The recorded manual deadline is today.",
    "The open manual obligation is due today in its jurisdiction.",
  ],
  overdue: [
    "The recorded manual deadline has passed.",
    "The manual obligation remains open after its recorded deadline.",
  ],
  corporate_consent_missing: [
    "The posting has no linked consent evidence.",
    "A consent record is missing from the approved posting evidence.",
  ],
  instrument_evidence_missing: [
    "The posting has no linked instrument evidence.",
    "An instrument version is missing from the approved posting evidence.",
  ],
  instrument_evidence_unavailable: [
    "The linked instrument version is unavailable to the sweep.",
    "The sweep could not verify the linked instrument version.",
  ],
  signature_evidence_missing: [
    "Signature evidence is missing for the verified instrument version.",
    "The sweep found no signature evidence for the current instrument version.",
  ],
  instrument_term_mismatch: [
    "A reviewed instrument term differs from the posted transaction.",
    "The posted transaction and the reviewed instrument term disagree.",
  ],
} as const satisfies Record<
  z.infer<typeof explanationKind>,
  readonly [string, string]
>;

for (const choices of Object.values(descriptions)) Object.freeze(choices);

const instruction =
  "Choose one supplied summary and repeat the supplied proposed review step verbatim.";

type SweepTask = Extract<AgentRunRequest, { kind: "scheduled" }>["task"];
const deadlineReview = "Review the deadline with the designated reviewer.";
const review = {
  approaching: ["compliance_deadlines", deadlineReview],
  due_today: ["compliance_deadlines", deadlineReview],
  overdue: ["compliance_deadlines", deadlineReview],
  corporate_consent_missing: [
    "record_integrity",
    "Ask counsel to verify and link the consent record.",
  ],
  instrument_evidence_missing: [
    "record_integrity",
    "Locate and verify the exact instrument version.",
  ],
  instrument_evidence_unavailable: [
    "record_integrity",
    "Verify access to the linked instrument version.",
  ],
  signature_evidence_missing: [
    "record_integrity",
    "Ask counsel to verify signature evidence for this instrument version.",
  ],
  instrument_term_mismatch: [
    "record_integrity",
    "Ask counsel to reconcile the reviewed instrument term with the posted transaction.",
  ],
} as const satisfies Record<SweepNote["kind"], readonly [SweepTask, string]>;

// T35 generates its stable reservation ID as a lowercase UUIDv8.
const operationId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/u);

function dataFields(
  value: unknown,
  prototype: object,
  keys: readonly string[],
) {
  if (
    !value ||
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== prototype ||
    Reflect.ownKeys(value).length !== keys.length
  ) {
    return undefined;
  }
  const fields = Object.getOwnPropertyDescriptors(value);
  if (
    keys.every(
      (key) =>
        Object.hasOwn(fields, key) && Object.hasOwn(fields[key], "value"),
    )
  ) {
    return fields;
  }
}

/** Match the T35 request and return trusted wording with its call ID. */
export function matchSweepWording(task: SweepTask, request: unknown) {
  try {
    const fields = dataFields(request, Object.prototype, [
      "callId",
      "instruction",
      "summaries",
      "proposedNextStep",
    ]);
    if (!fields || fields.instruction.value !== instruction) return undefined;

    const callId = operationId.safeParse(fields.callId.value);
    const choices = dataFields(fields.summaries.value, Array.prototype, [
      "0",
      "1",
      "length",
    ]);
    if (!callId.success || !choices || choices.length.value !== 2) {
      return undefined;
    }

    for (const kind of Object.keys(review) as SweepNote["kind"][]) {
      const [detector, proposedNextStep] = review[kind];
      const summaries = descriptions[kind];
      if (
        detector === task &&
        fields.proposedNextStep.value === proposedNextStep &&
        choices[0].value === summaries[0] &&
        choices[1].value === summaries[1]
      ) {
        return {
          callId: callId.data,
          instruction,
          summaries,
          proposedNextStep,
        };
      }
    }
  } catch {
    return undefined;
  }
}

export const sweepExplanationSchema = z.strictObject({
  summary: z.string().min(1).max(128),
  proposedNextStep: z.string().min(1).max(128),
});

export type SweepExplanationRequest = {
  callId: string;
  instruction: string;
  summaries: readonly [string, string];
  proposedNextStep: string;
};

export function explanationRequest(
  callId: string,
  kind: SweepNote["kind"],
  proposedNextStep: string,
): SweepExplanationRequest {
  return {
    callId,
    instruction,
    summaries: descriptions[kind],
    proposedNextStep,
  };
}

export function chooseExplanation(
  kind: SweepNote["kind"],
  request: SweepExplanationRequest,
  value: unknown,
): SweepNote {
  const parsed = sweepExplanationSchema.safeParse(value);
  const note = { kind, proposedNextStep: request.proposedNextStep };
  if (
    !parsed.success ||
    parsed.data.proposedNextStep !== note.proposedNextStep
  ) {
    return { ...note, choice: "fallback" };
  }
  const { summary } = parsed.data;
  const [primary, alternate] = request.summaries;
  if (summary === primary) return { ...note, choice: "primary" };
  if (summary === alternate) return { ...note, choice: "alternate" };
  return { ...note, choice: "fallback" };
}

export function describeNote(note: SweepNote) {
  const source = note.choice === "fallback" ? "fallback" : "model";
  return {
    summary: descriptions[note.kind][note.choice === "alternate" ? 1 : 0],
    proposedNextStep: note.proposedNextStep,
    source,
  };
}
