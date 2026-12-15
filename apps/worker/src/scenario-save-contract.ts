import {
  decodeProposalJsonBytes,
  parseSimulationEnvelope,
} from "@opencharter/equity/server";
import { z } from "zod";
import { holderSelection } from "./holder-replay/schema.ts";

const envelopeBytes = 64 * 1024;
export const scenarioSaveRequestBytes = envelopeBytes + 2048;

const timestamp = holderSelection.shape.membership_updated_at;
const revision = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,18})(?![\s\S])/u)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
const name = z.string().refine((value) => {
  const characters = Array.from(value);
  return (
    characters.length >= 1 &&
    characters.length <= 120 &&
    !value.startsWith(" ") &&
    !value.endsWith(" ") &&
    characters.every((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
  );
});
export const scenarioUuid = z
  .uuidv4()
  .refine((value) => value === value.toLowerCase());

const command = holderSelection.extend({
  submission_id: scenarioUuid,
  confirmed: z.literal(true),
  confirmed_revision: revision,
  name,
  envelope: z.unknown(),
});

export const scenarioOpenReceipt = z.strictObject({
  id: scenarioUuid,
  name,
  ledger_revision: revision,
  created_at: timestamp,
  envelope: z.unknown(),
});

// JSONB text inserts a space after each member separator and object colon.
// The T40 parser bounds the tree and allows only safe integers and Unicode.
function jsonbSeparators(value: unknown): number {
  if (value === null || typeof value !== "object") return 0;
  const entries: unknown[] = Object.values(value);
  return (
    Math.max(0, entries.length - 1) +
    (Array.isArray(value) ? 0 : entries.length) +
    entries.reduce<number>((total, item) => total + jsonbSeparators(item), 0)
  );
}

export function boundedSimulationEnvelope(input: unknown) {
  const result = parseSimulationEnvelope(input);
  if (
    result.ok &&
    Buffer.byteLength(JSON.stringify(result.value)) +
      jsonbSeparators(result.value) <=
      envelopeBytes
  )
    return result.value;
}

export function parseScenarioSave(bytes: Uint8Array) {
  if (bytes.byteLength > scenarioSaveRequestBytes) return;
  const decoded = decodeProposalJsonBytes(bytes);
  if (!decoded.ok) return;
  const parsed = command.safeParse(decoded.value);
  if (!parsed.success) return;
  const envelope = boundedSimulationEnvelope(parsed.data.envelope);
  if (!envelope) return;
  const { baseline } = envelope.inputs;
  if (
    baseline.kind === "ledger" &&
    baseline.revision !== parsed.data.confirmed_revision
  )
    return;
  return { ...parsed.data, envelope };
}

export type ScenarioSaveCommand = NonNullable<
  ReturnType<typeof parseScenarioSave>
>;
