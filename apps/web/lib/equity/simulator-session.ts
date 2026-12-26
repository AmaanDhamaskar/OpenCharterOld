import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { readBoundEquityLedgerSnapshot } from "@opencharter/core/server/equity-ledger";
import {
  buildCapTable,
  parseSimulationEnvelope,
  simulateScenario,
  type CapTable,
  type SimulationLedger,
} from "@opencharter/equity/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  EquityLedgerReadError,
  openEquityLedgerSession,
  type EquityLedgerTransport,
  type readBoundEquityLedger,
} from "./ledger-read.ts";

const maxEnvelopeBytes = 64 * 1024;
const cutoff = z.iso.date().refine((date) => !date.startsWith("0000-"));

type BoundRead = Awaited<ReturnType<typeof readBoundEquityLedger>>;
type Selection = BoundRead["selection"];
type Actor = Pick<Selection, "companyId" | "userId">;

export type SimulatorBinding = Readonly<{
  selection: Selection;
  asOf: string | null;
  sessionFingerprint?: string;
}>;

export function simulatorSessionFingerprint(bearer: string) {
  return createHash("sha256").update(bearer).digest("hex");
}

type SimulatorError =
  | EquityLedgerReadError["code"]
  | "cancelled"
  | "opening_unavailable"
  | "invalid_scenario_input"
  | "invalid_scenario_terms";

function failure(code: SimulatorError) {
  return { ok: false, code } as const;
}

type LedgerRequest =
  | ({ mode: "initial" } & Actor)
  | { mode: "continuation"; selection: Selection };

async function withSimulatorAccess<T>(
  request: LedgerRequest,
  use: (read: BoundRead) => T,
  signal?: AbortSignal,
  sessionFingerprint?: string,
  transport?: EquityLedgerTransport,
) {
  try {
    return await readBoundEquityLedgerSnapshot(
      request,
      async (...args) => {
        const session = await openEquityLedgerSession(...args, transport);
        if (
          sessionFingerprint !== undefined &&
          simulatorSessionFingerprint(session.bearer) !== sessionFingerprint
        ) {
          throw new EquityLedgerReadError("unauthenticated");
        }
        return session;
      },
      async (read, activity) => {
        const { role, workspaceScopes } = read.selection;
        if (
          !getEquityPermissions({ role, workspace_scopes: workspaceScopes })
            .canSimulate
        ) {
          throw new EquityLedgerReadError("forbidden");
        }
        const outcome = use(read);
        await activity.recheckAuthority();
        return outcome;
      },
      signal,
    );
  } catch (error) {
    if (signal?.aborted) return failure("cancelled");
    return failure(
      error instanceof EquityLedgerReadError ? error.code : "unavailable",
    );
  }
}

function recordsFrom(snapshot: BoundRead["snapshot"]) {
  return snapshot.objects.map(({ payload }) => payload);
}

function openingChoices(table: CapTable) {
  const { stockClasses, stakeholders, fullyDiluted, unpricedInstruments } =
    table;
  return {
    holders: stakeholders.map(({ id, legalName }) => ({
      id,
      label: legalName,
    })),
    classes: stockClasses.map(({ id, name, classType }) => ({
      id,
      label: name,
      classType,
    })),
    pools: fullyDiluted.entries.flatMap((entry) =>
      entry.kind === "available-reserve"
        ? [
            {
              planId: entry.id,
              classIds: entry.candidateClassIds,
              availableShares: entry.shares,
            },
          ]
        : [],
    ),
    instruments: unpricedInstruments.map(
      ({ securityId, holderId, instrumentType, principal }) => ({
        securityId,
        holderId,
        instrumentType,
        principal,
      }),
    ),
  };
}

/** Open a simulator for the authenticated workspace. A null cutoff selects fictional inputs. */
export async function openSimulatorSession(
  actor: Actor,
  requestedCutoff: unknown,
  signal?: AbortSignal,
  sessionFingerprint?: string,
  transport?: EquityLedgerTransport,
) {
  const date = cutoff.nullable().safeParse(requestedCutoff);
  if (!date.success) return failure("invalid_request");

  return withSimulatorAccess(
    { mode: "initial", companyId: actor.companyId, userId: actor.userId },
    ({ selection, snapshot }) => {
      const asOf = date.data;
      const binding: SimulatorBinding = Object.freeze({
        selection,
        asOf,
        ...(sessionFingerprint !== undefined && { sessionFingerprint }),
      });
      if (asOf === null) return { ok: true, binding, choices: null } as const;

      const opening = buildCapTable(
        recordsFrom(snapshot),
        asOf,
        "include-available-reserves",
      );
      if (!opening.ok || opening.value.issuerAuthorization === null)
        return failure("opening_unavailable");

      return {
        ok: true,
        binding,
        choices: openingChoices(opening.value),
      } as const;
    },
    signal,
    sessionFingerprint,
    transport,
  );
}

/** Recheck a draft opening without running a calculation. */
export function recheckSimulatorSession(
  binding: SimulatorBinding,
  signal: AbortSignal,
  transport?: EquityLedgerTransport,
) {
  return withSimulatorAccess(
    { mode: "continuation", selection: binding.selection },
    () => ({ ok: true }) as const,
    signal,
    binding.sessionFingerprint,
    transport,
  );
}

/** Use the server's confirmed binding and an untrusted, complete T40 envelope. */
export async function runSimulatorSession(
  binding: SimulatorBinding,
  input: unknown,
  signal?: AbortSignal,
  transport?: EquityLedgerTransport,
) {
  const parsed = parseSimulationEnvelope(input);
  if (
    !parsed.ok ||
    Buffer.byteLength(JSON.stringify(parsed.value)) > maxEnvelopeBytes
  ) {
    return failure("invalid_scenario_input");
  }

  const envelope = parsed.value;
  return withSimulatorAccess(
    { mode: "continuation", selection: binding.selection },
    ({ selection, snapshot }) => {
      const { baseline } = envelope.inputs;
      let ledger: SimulationLedger | undefined;
      if (baseline.kind === "ledger") {
        if (
          baseline.asOf !== binding.asOf ||
          baseline.revision !== selection.revision
        ) {
          return failure("changed");
        }
        ledger = {
          revision: selection.revision,
          records: recordsFrom(snapshot),
        };
      } else if (binding.asOf !== null) {
        return failure("changed");
      }

      const simulated = simulateScenario(envelope, ledger);
      if (!simulated.ok) return failure(simulated.code);
      return {
        ok: true,
        selection,
        envelope,
        result: simulated.value,
      } as const;
    },
    signal,
    binding.sessionFingerprint,
    transport,
  );
}
