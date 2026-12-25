import { civilDateSchema, workspaceScopeSchema } from "@opencharter/core";
import { z } from "zod";

export const assistantLedgerRevisionSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");

const option = {
  id: z.string().regex(/^[a-z0-9-]+$/u),
  label: z.string().trim().min(1),
};
const request = z.union([
  z.strictObject({
    ...option,
    command: z.strictObject({
      task: z.literal("vault_read"),
      output: z.enum(["answer", "record_summary"]),
    }),
  }),
  z.strictObject({
    ...option,
    command: z.strictObject({
      task: z.literal("equity_cap_table"),
      output: z.literal("answer"),
      question: z.strictObject({
        kind: z.enum(["outstanding", "fully_diluted"]),
      }),
      asOf: civilDateSchema,
      revision: assistantLedgerRevisionSchema,
    }),
  }),
  z.strictObject({
    ...option,
    command: z.strictObject({ task: z.literal("compliance_obligations") }),
    complianceSelection: z.strictObject({
      kind: z.literal("list"),
      status: z.literal("open"),
    }),
  }),
]);

const workspace = z
  .strictObject({
    workspace: workspaceScopeSchema,
    label: option.label,
    requests: z.array(request).min(1),
    canProposeClosure: z.literal(true).optional(),
  })
  .refine(
    ({ workspace, requests, canProposeClosure }) =>
      (!canProposeClosure || workspace === "compliance") &&
      new Set(requests.map(({ id }) => id)).size === requests.length &&
      requests.every(({ command }) => {
        if (command.task === "equity_cap_table") return workspace === "equity";
        if (command.task === "compliance_obligations")
          return workspace === "compliance";
        return true;
      }),
  );

export const assistantOptionsResponseSchema = z.strictObject({
  workspaces: z.array(workspace).refine((items) => {
    const scopes = items.map(({ workspace }) => workspace);
    return new Set(scopes).size === scopes.length;
  }),
});

export type AssistantOptionsResponse = z.infer<
  typeof assistantOptionsResponseSchema
>;
