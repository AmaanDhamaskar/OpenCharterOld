import type { ModelSettings, ModelTask } from "@opencharter/agent";
import { decodeUniqueJson } from "../journal/rpc-json.ts";
import { claimsSchema, sessionSchema } from "../journal/schema.ts";
import { createJournalTransport } from "../journal/transport.ts";
import { createGuardedModelCall } from "./index.ts";
import {
  matchesReservation,
  reservationRows,
  type BudgetActivity,
  type BudgetDatabase,
  type ReserveArgs,
  type SettleArgs,
} from "./rpc.ts";

// Retain failed-settlement halts across all bindings for the life of the worker.
const haltedRuns = new Set<string>();

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const bearerShape = /^[\w-]+\.([\w-]+)\.[\w-]+$/u;

function readClaims(accessToken: string) {
  const jwt = bearerShape.exec(accessToken);
  if (!jwt || jwt[0] !== accessToken) return;
  try {
    return claimsSchema.parse(
      decodeUniqueJson(utf8.decode(Buffer.from(jwt[1], "base64url"))),
    );
  } catch {
    // Auth still verifies the signature and identity before any database call.
  }
}

function readSession(input: unknown) {
  try {
    if (!input || typeof input !== "object") return;
    const fields = Object.getOwnPropertyDescriptors(input);
    if (
      Reflect.ownKeys(fields).length !== 3 ||
      !["run", "runId", "accessToken"].every((key) =>
        Object.hasOwn(fields[key] ?? {}, "value"),
      )
    ) {
      return;
    }
    const parsed = sessionSchema.safeParse({
      run: fields.run.value,
      runId: fields.runId.value,
      accessToken: fields.accessToken.value,
    });
    if (parsed.success && parsed.data.run.kind === "interactive")
      return parsed.data;
  } catch {
    // Malformed input is denied without surfacing its values.
  }
}

export function createSupabaseGuardedModelCall({
  env,
  session,
  settings,
  task,
  timeoutMs,
}: {
  env: NodeJS.ProcessEnv;
  session: unknown;
  settings: ModelSettings;
  task: ModelTask;
  timeoutMs?: number;
}) {
  const parsed = readSession(session);
  const transport = createJournalTransport(env);
  if (!transport || !parsed) return undefined;

  const { run, runId, accessToken } = parsed;
  const runKey = run.companyId + "/" + runId;
  const bearer = readClaims(accessToken);
  if (!bearer || bearer.sub !== run.userId || bearer.exp * 1000 <= Date.now())
    return undefined;

  const journalTransport = transport;
  const { exp, ...claims } = bearer;
  const checkSession = () => {
    if (exp * 1000 <= Date.now()) throw new Error();
  };

  async function exchange(
    operation: "reserve" | "settle",
    args: ReserveArgs | SettleArgs,
    activity: BudgetActivity,
  ) {
    const check = () => {
      checkSession();
      activity.check();
    };
    check();
    await journalTransport.verifyUser(accessToken, run.userId, activity.signal);
    const { rows } = await journalTransport.rpc(
      operation,
      args,
      1,
      activity.signal,
      check,
    );
    check();
    return rows;
  }

  const database: BudgetDatabase = {
    rpc(method, args, activity) {
      return exchange(
        method === "reserve_agent_model_call" ? "reserve" : "settle",
        args,
        activity,
      );
    },
    async confirm(reserve, receipt, state, activity) {
      // The exact reservation replay reads the committed call under T10's
      // locks and rechecks live authority, including that the run is active.
      const [saved] = reservationRows.parse(
        await exchange("reserve", reserve, activity),
      );
      if (
        saved.created ||
        saved.state !== state ||
        saved.reserved_at.micros !== receipt.reserved_at.micros ||
        !matchesReservation(saved, reserve)
      ) {
        throw new Error();
      }
    },
    checkSession,
  };

  return createGuardedModelCall({
    database,
    scope: { run, runId, claims },
    settings,
    task,
    timeoutMs,
    runHalt: {
      isHalted: () => haltedRuns.has(runKey),
      halt: () => {
        haltedRuns.add(runKey);
      },
    },
  });
}
