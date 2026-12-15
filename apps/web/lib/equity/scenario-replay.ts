import "server-only";

import type { readEquityLedgerSnapshot } from "@opencharter/core/server/equity-ledger";
import { z } from "zod";
import { EquityLedgerReadError } from "./ledger-read";
import {
  readScenarioJson,
  type ScenarioActivity,
  type ScenarioConnection,
} from "./private-scenario-transport";

const envelopeBytes = 64 * 1024;

const uuid = z.guid().refine((value) => value === value.toLowerCase());
const utcTimestamp = z.iso
  .datetime({ offset: true })
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .refine((value) => !value.startsWith("0000-"));
const revision = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,18})$/u)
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

export const scenarioMetadata = z.strictObject({
  id: uuid,
  name,
  ledger_revision: revision,
  created_at: utcTimestamp,
});
const openReceipt = scenarioMetadata.extend({
  envelope: z.strictObject({
    version: z.literal(1),
    engine_version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u),
    inputs: z.record(z.string(), z.unknown()),
  }),
});

export async function readScenarioOpenReceipt(
  session: ScenarioConnection,
  request: {
    kind: "open_private_scenario" | "open_shared_scenario";
    body: string;
  },
  activity: ScenarioActivity,
) {
  const scenario = openReceipt.safeParse(
    await readScenarioJson(
      session,
      { ...request, byteLimit: envelopeBytes + 1024 },
      activity,
    ),
  );
  if (
    !scenario.success ||
    Buffer.byteLength(JSON.stringify(scenario.data.envelope)) > envelopeBytes
  ) {
    throw new EquityLedgerReadError("unavailable");
  }
  return scenario.data;
}

type LedgerSnapshot = Awaited<ReturnType<typeof readEquityLedgerSnapshot>>;

export function selectScenarioLedgerPrefix(
  snapshot: LedgerSnapshot,
  revision: string,
) {
  const savedRevision = BigInt(revision);
  const end = snapshot.objects.findIndex(
    (row) => BigInt(row.ledger_revision) > savedRevision,
  );
  const objects = snapshot.objects.slice(
    0,
    end === -1 ? snapshot.objects.length : end,
  );
  if ((objects.at(-1)?.ledger_revision ?? "0") !== revision)
    throw new EquityLedgerReadError("changed");
  return { companyId: snapshot.companyId, revision, objects };
}
