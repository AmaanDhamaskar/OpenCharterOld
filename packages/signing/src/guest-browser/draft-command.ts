// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { closed, flowId } from "./contracts.ts";

export const draftCommand = z.enum([
  "field-plan",
  "submit-draft",
  "confirm-draft",
]);
export type DraftCommand = z.output<typeof draftCommand>;

const plan = closed({ flowId });
const scalarText = z.string().max(1_024);
const value = z.union([
  scalarText.refine((text) => !/\p{Cs}/u.test(text)),
  z.boolean(),
]);
const submission = closed({
  flowId,
  values: z.array(value).min(1).max(envelopePlanLimits.fields),
});
const confirmation = closed({ flowId, confirmed: z.literal(true) });
const bodies = {
  "field-plan": plan,
  "submit-draft": submission,
  "confirm-draft": confirmation,
};

export function readDraftCommandBody(command: DraftCommand, body: string) {
  try {
    const parsed: unknown = JSON.parse(body);
    if (command === "submit-draft") {
      const selected = submission.safeParse(parsed);
      if (selected.success && JSON.stringify(selected.data) === body) {
        return {
          command,
          ...selected.data,
          values: Object.freeze(selected.data.values),
        } as const;
      }
    } else {
      const selected = bodies[command].safeParse(parsed);
      if (selected.success && JSON.stringify(selected.data) === body) {
        if (command === "confirm-draft") {
          return {
            command,
            flowId: selected.data.flowId,
            confirmed: true,
          } as const;
        }
        return { command, flowId: selected.data.flowId } as const;
      }
    }
  } catch {
    return undefined;
  }
}
