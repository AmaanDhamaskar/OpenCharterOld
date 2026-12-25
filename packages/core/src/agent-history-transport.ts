import {
  agentHistoryRequestSchema,
  agentHistoryResponseSchema,
  type AgentHistoryRequest,
} from "./agent-history.ts";
import { agentWireLimits } from "./agent-wire/events.ts";
import { parseCanonicalAgentJson } from "./agent-wire/json.ts";

export const agentHistoryPath = "/agent/history";
export const agentHistoryLimits = Object.freeze({
  requestBytes: agentWireLimits.requestBytes,
  responseBytes: agentWireLimits.frameBytes + 2 * agentWireLimits.requestBytes,
  bearerUnits: 8_192,
  deadlineMs: 90_000,
});

const encoder = new TextEncoder();

function encodeJson(value: unknown) {
  try {
    return encoder.encode(JSON.stringify(value));
  } catch {
    // Keep serialization failures free of private data.
  }
}

export function parseAgentHistoryRequest(bytes: Uint8Array) {
  return parseCanonicalAgentJson(
    bytes,
    agentHistoryLimits.requestBytes,
    agentHistoryRequestSchema,
  );
}

export function encodeAgentHistoryRequest(selection: AgentHistoryRequest) {
  const bytes = encodeJson(selection);
  if (!bytes || parseAgentHistoryRequest(bytes)) return bytes;
  bytes.fill(0);
}

/** Return only the browser projection after verifying the private binding. */
export function parseAgentHistoryResponse(
  bytes: Uint8Array,
  expected: AgentHistoryRequest,
) {
  const response = parseCanonicalAgentJson(
    bytes,
    agentHistoryLimits.responseBytes,
    agentHistoryResponseSchema,
  );
  if (!response) return undefined;

  const selection = agentHistoryRequestSchema.safeParse(expected);
  if (!selection.success) return undefined;

  const { binding, detail } = response;
  const left = binding.run;
  const right = selection.data.run;
  if (
    binding.runId === selection.data.runId &&
    left.companyId === right.companyId &&
    left.userId === right.userId &&
    left.membershipId === right.membershipId &&
    left.membershipUpdatedAt === right.membershipUpdatedAt &&
    left.kind === right.kind &&
    left.workspace === right.workspace &&
    left.task === right.task
  ) {
    return detail;
  }
}

export function encodeAgentHistoryResponse(
  selection: AgentHistoryRequest,
  detail: unknown,
) {
  const bytes = encodeJson({ version: 1, binding: selection, detail });
  if (!bytes || parseAgentHistoryResponse(bytes, selection)) return bytes;
  bytes.fill(0);
}
