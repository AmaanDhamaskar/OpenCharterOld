import type {
  AgentRunRequest,
  AgentWireEvent,
  AgentWireRequest,
} from "@opencharter/core";
import { z } from "zod";

export type Command = AgentWireRequest["command"];
export type Result = Extract<AgentWireEvent, { type: "final" }>["result"];
export type Run = Extract<AgentRunRequest, { kind: "interactive" }>;
export type Ledger = Extract<Result, { kind: "ledger_answer" }>["ledger"];
export type Vault = Extract<Result, { kind: "vault_answer" }>["vault"];
export type Pending = Extract<Result, { kind: "pending_action" }>;

export const id = z.guid().refine((value) => value === value.toLowerCase());
const status = z.enum(["open", "completed"]);
export const complianceSelectionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("list"), status: status.optional() }),
  z.strictObject({
    kind: z.literal("exact"),
    obligationId: id,
    revision: z.int().min(1).max(2_147_483_647),
    status,
  }),
]);
export type ComplianceSelection = z.infer<typeof complianceSelectionSchema>;

export function utcMicros(value: string) {
  const [seconds, fraction = ""] = value
    .replace(/(?:Z|\+00:00)$/u, "")
    .split(".");
  return `${seconds}.${fraction.padEnd(6, "0")}Z`;
}
