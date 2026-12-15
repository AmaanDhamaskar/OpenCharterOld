import "server-only";

import {
  getEquityPermissions,
  membershipRoleSchema,
  workspaceScopesSchema,
} from "@opencharter/core";
import { readBoundEquityLedgerSnapshot } from "@opencharter/core/server/equity-ledger";
import { z } from "zod";
import { EquityLedgerReadError, openEquityLedgerSession } from "./ledger-read";
import {
  readScenarioJson,
  type ScenarioActivity,
} from "./private-scenario-transport";

const pageSize = 100;
const pageBytes = 64 * 1024;
const envelopeBytes = 64 * 1024;
const deadlineMs = 10_000;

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

const scope = z.strictObject({ companyId: uuid, userId: uuid });
const listInput = scope.extend({ afterId: uuid.optional() });
const openInput = scope.extend({ scenarioId: uuid });
const grantRows = z
  .array(
    z.strictObject({
      company_id: uuid,
      user_id: uuid,
      id: uuid,
      updated_at: utcTimestamp,
      role: membershipRoleSchema,
      workspace_scopes: workspaceScopesSchema,
    }),
  )
  .max(1);
const metadata = z.strictObject({
  id: uuid,
  name,
  ledger_revision: revision,
  created_at: utcTimestamp,
});
const openReceipt = metadata.extend({
  envelope: z.strictObject({
    version: z.literal(1),
    engine_version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u),
    inputs: z.record(z.string(), z.unknown()),
  }),
});
const page = z.array(metadata).max(pageSize);

type Scope = z.infer<typeof scope>;
type Session = Awaited<ReturnType<typeof openEquityLedgerSession>>;

function parse<S extends z.ZodType>(
  schema: S,
  value: unknown,
  code: "invalid_request" | "unavailable",
) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new EquityLedgerReadError(code);
  return parsed.data;
}

function requireManagement(role: unknown, workspace_scopes: unknown) {
  if (
    !getEquityPermissions({ role, workspace_scopes }).canManagePrivateScenarios
  )
    throw new EquityLedgerReadError("forbidden");
}

async function withListDeadline<T>(
  cancellation: AbortSignal | undefined,
  list: (activity: ScenarioActivity) => Promise<T>,
) {
  const deadline = performance.now() + deadlineMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deadlineMs);
  const signal = cancellation
    ? AbortSignal.any([cancellation, controller.signal])
    : controller.signal;
  const checkActive = () => {
    if (performance.now() >= deadline) controller.abort();
    signal.throwIfAborted();
  };
  let onAbort: (() => void) | undefined;
  try {
    checkActive();
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new EquityLedgerReadError("unavailable"));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const result = await Promise.race([
      interrupted,
      list({ signal, checkActive }),
    ]);
    checkActive();
    return result;
  } catch (error) {
    if (controller.signal.aborted || performance.now() >= deadline)
      throw new EquityLedgerReadError("timeout");
    if (cancellation?.aborted || !(error instanceof EquityLedgerReadError))
      throw new EquityLedgerReadError("unavailable");
    throw error;
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

async function readManagementGrant(
  connection: Session,
  { companyId, userId }: Scope,
  activity: ScenarioActivity,
) {
  const [grant] = parse(
    grantRows,
    await readScenarioJson(
      connection,
      { kind: "membership", companyId, userId },
      activity,
    ),
    "unavailable",
  );
  if (!grant || grant.company_id !== companyId || grant.user_id !== userId)
    throw new EquityLedgerReadError("forbidden");
  requireManagement(grant.role, grant.workspace_scopes);
  return grant;
}

/** List one audited page for the signed-in owner and current grant. */
export async function listPrivateScenarios(
  input: unknown,
  signal?: AbortSignal,
) {
  const { companyId, userId, afterId } = parse(
    listInput,
    input,
    "invalid_request",
  );
  const selection = { companyId, userId };
  return withListDeadline(signal, async ({ signal, checkActive }) => {
    const session = await openEquityLedgerSession(
      selection,
      signal,
      checkActive,
    );
    const { recheckSession } = session;
    if (!recheckSession) throw new EquityLedgerReadError("unavailable");
    const activity = {
      signal,
      checkActive() {
        checkActive();
        if (session.expiry <= Date.now())
          throw new EquityLedgerReadError("unauthenticated");
      },
    };

    const grant = await readManagementGrant(session, selection, activity);
    const scenarios = parse(
      page,
      await readScenarioJson(
        session,
        {
          kind: "list_private_scenarios",
          byteLimit: pageBytes,
          body: JSON.stringify({
            p_company_id: companyId,
            p_membership_id: grant.id,
            p_membership_updated_at: grant.updated_at,
            p_after_id: afterId ?? null,
          }),
        },
        activity,
      ),
      "unavailable",
    );

    let previous = afterId ?? "";
    for (const scenario of scenarios) {
      if (scenario.id <= previous)
        throw new EquityLedgerReadError("unavailable");
      previous = scenario.id;
    }

    async function recheckGrant() {
      const current = await readManagementGrant(session, selection, activity);
      if (
        current.id !== grant.id ||
        current.updated_at !== grant.updated_at ||
        current.role !== grant.role ||
        current.workspace_scopes.join() !== grant.workspace_scopes.join()
      ) {
        throw new EquityLedgerReadError("changed");
      }
    }

    await recheckSession();
    await recheckGrant();
    await session.verifyBearer();
    await recheckGrant();
    activity.checkActive();
    return {
      scenarios,
      nextAfterId: scenarios.length === pageSize ? previous : null,
    };
  });
}

/** Open one audited scenario and release only its immutable ledger prefix. */
export async function openPrivateScenario(
  input: unknown,
  signal?: AbortSignal,
) {
  const { companyId, userId, scenarioId } = parse(
    openInput,
    input,
    "invalid_request",
  );
  let session: Session;
  return readBoundEquityLedgerSnapshot(
    { mode: "initial", companyId, userId },
    async (...args) => {
      session = await openEquityLedgerSession(...args);
      return session;
    },
    async ({ snapshot, selection }, activity) => {
      requireManagement(selection.role, selection.workspaceScopes);
      const scenario = parse(
        openReceipt,
        await readScenarioJson(
          session,
          {
            kind: "open_private_scenario",
            byteLimit: envelopeBytes + 1024,
            body: JSON.stringify({
              p_company_id: selection.companyId,
              p_membership_id: selection.membershipId,
              p_membership_updated_at: selection.membershipUpdatedAt,
              p_scenario_id: scenarioId,
            }),
          },
          activity,
        ),
        "unavailable",
      );
      if (
        scenario.id !== scenarioId ||
        Buffer.byteLength(JSON.stringify(scenario.envelope)) > envelopeBytes
      ) {
        throw new EquityLedgerReadError("unavailable");
      }

      const savedRevision = BigInt(scenario.ledger_revision);
      const end = snapshot.objects.findIndex(
        (row) => BigInt(row.ledger_revision) > savedRevision,
      );
      const objects = snapshot.objects.slice(
        0,
        end === -1 ? snapshot.objects.length : end,
      );
      if ((objects.at(-1)?.ledger_revision ?? "0") !== scenario.ledger_revision)
        throw new EquityLedgerReadError("changed");

      await activity.recheckAuthority();
      return {
        scenario,
        ledger: { companyId, revision: scenario.ledger_revision, objects },
      };
    },
    signal,
  );
}
