import { z } from "zod";
import {
  agentProgressEventSchema,
  agentWireLimits,
  assistantResultVariants,
} from "./events.ts";

export { progressSteps } from "./events.ts";

export const assistantBrowserLimits = Object.freeze({
  frameBytes: agentWireLimits.frameBytes,
  streamBytes: agentWireLimits.streamBytes,
  frames: agentWireLimits.frames,
});

const {
  ledgerAnswer,
  vaultAnswer,
  obligationsAnswer,
  recordDraft,
  financingDraft,
  pendingAction,
  incomplete,
  failure,
} = assistantResultVariants;

function matchesLedger(
  ledger: z.infer<typeof ledgerAnswer.shape.ledger>,
): boolean {
  return (
    (ledger.question.kind === "fully_diluted") ===
    (ledger.value.unit === "common-equivalent shares")
  );
}

const successfulResults = [
  ledgerAnswer.refine(({ ledger }) => matchesLedger(ledger)),
  vaultAnswer,
  obligationsAnswer,
  recordDraft.refine(({ ledger, vault, partialSearch }) => {
    if (!ledger) return !partialSearch || vault !== null;
    return (
      !vault &&
      !partialSearch &&
      (ledger.question.kind === "outstanding" ||
        ledger.question.kind === "fully_diluted") &&
      matchesLedger(ledger)
    );
  }),
  financingDraft,
  incomplete.refine(
    ({ vault, reason }) => !vault || reason === "partial_record",
  ),
] as const;

export const assistantBrowserSuccessSchema = z.discriminatedUnion(
  "kind",
  successfulResults,
);

const result = z.discriminatedUnion("kind", [
  ...successfulResults,
  pendingAction,
  failure,
]);

export type AssistantBrowserResult = z.infer<typeof result>;

export const assistantBrowserEventSchema = z.discriminatedUnion("type", [
  agentProgressEventSchema,
  z.strictObject({ type: z.literal("final"), result }),
]);
