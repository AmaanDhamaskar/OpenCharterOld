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
  withScenarioDeadline,
} from "./private-scenario-transport";
import {
  readScenarioOpenReceipt,
  scenarioMetadata,
  selectScenarioLedgerPrefix,
} from "./scenario-replay";

const pageSize = 100;
const pageBytes = 64 * 1024;

const uuid = z.guid().refine((value) => value === value.toLowerCase());
const utcTimestamp = z.iso
  .datetime({ offset: true })
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .refine((value) => !value.startsWith("0000-"));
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
const page = z.array(scenarioMetadata).max(pageSize);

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
  return withScenarioDeadline(signal, async ({ signal, checkActive }) => {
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
      const scenario = await readScenarioOpenReceipt(
        session,
        {
          kind: "open_private_scenario",
          body: JSON.stringify({
            p_company_id: selection.companyId,
            p_membership_id: selection.membershipId,
            p_membership_updated_at: selection.membershipUpdatedAt,
            p_scenario_id: scenarioId,
          }),
        },
        activity,
      );
      if (scenario.id !== scenarioId)
        throw new EquityLedgerReadError("unavailable");

      const ledger = selectScenarioLedgerPrefix(
        snapshot,
        scenario.ledger_revision,
      );
      await activity.recheckAuthority();
      return { scenario, ledger };
    },
    signal,
  );
}
