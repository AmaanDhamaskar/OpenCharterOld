import { loadMasterKey } from "@opencharter/signing";
import { z } from "zod";
import { decodeIntegerRpcJson } from "../journal/rpc-json.ts";
import { claimsSchema } from "../journal/schema.ts";

const keyConfigLimit = 16 * 1024;
const keyMap = z.record(
  claimsSchema.shape.sub,
  z.record(z.string(), z.unknown()),
);

export function createAgentJournalKeys(env: NodeJS.ProcessEnv) {
  const configured = env.WORKER_AGENT_WRAPPED_COMPANY_KEYS;
  if (!configured || Buffer.byteLength(configured) > keyConfigLimit)
    return null;

  try {
    const keys = keyMap.parse(decodeIntegerRpcJson(configured));
    const entries = Object.entries(keys);
    if (entries.length === 0) return null;
    const companyKeys = loadMasterKey();
    for (const [companyId, wrapped] of entries) {
      // Validate the envelope and its tenant binding before activating.
      companyKeys.unwrapCompanyKey(companyId, wrapped).fill(0);
    }
    const wrappedKeys = new Map(entries);

    return {
      companyKeys,
      async readWrappedCompanyKey(companyId: string, signal: AbortSignal) {
        signal.throwIfAborted();
        const wrapped = wrappedKeys.get(companyId);
        if (!wrapped) throw new Error("Agent journal key is unavailable.");
        return { ...wrapped };
      },
    };
  } catch {
    return null;
  }
}
