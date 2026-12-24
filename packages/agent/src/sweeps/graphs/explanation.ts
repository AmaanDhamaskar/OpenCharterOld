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
    instruction:
      "Choose one supplied summary and repeat the supplied proposed review step verbatim.",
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
