import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import type { z } from "zod";
import { getEquityWorkerSession } from "../auth/session";
import { EquityLedgerReadError, openEquityLedgerSession } from "./ledger-read";
import {
  readScenarioJson,
  withScenarioDeadline,
  type ScenarioActivity,
} from "./private-scenario-transport";
import {
  comparableTimestamp,
  shareAttempt,
  shareGrant,
  shareGrantRows,
  shareId,
  shareReceipt,
  shareRecovery,
  shareSelection,
  storedShareRequest,
  type ShareActor,
  type ShareAttempt,
  type ShareReceipt,
  type StoredShareRequest,
} from "./scenario-share-input";

const rpcBytes = 4096;
const unknownOutcome = { status: "unknown" } as const;
type VerifiedOutcome = { status: "verified"; receipt: ShareReceipt };
type Outcome = typeof unknownOutcome | VerifiedOutcome;
type ShareProcedure =
  | "request_scenario_share"
  | "review_scenario_share"
  | "approve_scenario_share"
  | "revoke_scenario_share"
  | "read_scenario_share_receipt";

function parse<S extends z.ZodType>(
  schema: S,
  value: unknown,
  code: "invalid_request" | "unavailable",
) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new EquityLedgerReadError(code);
  return parsed.data;
}

function matchesOwner(
  request: ShareAttempt["confirmation"]["scope"],
  actor: ShareActor,
) {
  return (
    request.owner_id === actor.userId &&
    request.owner_membership_id === actor.membershipId
  );
}

function validateAttempt({ actor, confirmation }: ShareAttempt) {
  const { scope } = confirmation;
  if (
    actor.companyId !== scope.company_id ||
    (confirmation.action === "request" &&
      (!matchesOwner(scope, actor) ||
        comparableTimestamp(scope.owner_membership_updated_at) !==
          comparableTimestamp(actor.membershipUpdatedAt)))
  ) {
    throw new EquityLedgerReadError("invalid_request");
  }
}

function sameRequest(
  actual: StoredShareRequest,
  expected: ShareAttempt["confirmation"]["scope"],
  normalizeTimestamps = false,
) {
  return Object.entries(expected).every(([key, value]) => {
    const other = actual[key as keyof StoredShareRequest];
    if (normalizeTimestamps && key.endsWith("_at")) {
      return comparableTimestamp(value) === comparableTimestamp(other);
    }
    return value === other;
  });
}

async function openAuthority(
  actor: ShareActor,
  requirement: "owner" | "admin" | "manager",
  { signal, checkActive }: ScenarioActivity,
) {
  const session = await openEquityLedgerSession(actor, signal, checkActive);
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

  function validateGrant(grant: z.infer<typeof shareGrant> | undefined) {
    if (
      !grant ||
      grant.company_id !== actor.companyId ||
      grant.user_id !== actor.userId ||
      grant.id !== actor.membershipId ||
      comparableTimestamp(grant.updated_at) !==
        comparableTimestamp(actor.membershipUpdatedAt)
    ) {
      throw new EquityLedgerReadError("forbidden");
    }

    const permissions = getEquityPermissions({
      role: grant.role,
      workspace_scopes: grant.workspace_scopes,
    });
    const allowed =
      requirement === "admin"
        ? permissions.canApproveScenarioShare
        : requirement === "owner"
          ? permissions.canManagePrivateScenarios
          : permissions.canReadLedger;
    if (!allowed) throw new EquityLedgerReadError("forbidden");
    return grant;
  }

  async function readGrant() {
    const { companyId, userId } = actor;
    const [grant] = parse(
      shareGrantRows,
      await readScenarioJson(
        session,
        { kind: "membership", companyId, userId },
        activity,
      ),
      "unavailable",
    );
    return validateGrant(grant);
  }

  const grant = await readGrant();

  function recheckGrant(current: z.infer<typeof shareGrant>) {
    if (
      current.role !== grant.role ||
      current.workspace_scopes.join() !== grant.workspace_scopes.join()
    ) {
      throw new EquityLedgerReadError("changed");
    }
  }

  return {
    isAdmin: grant.role === "admin",
    async recheck() {
      await recheckSession();
      await session.verifyBearer();
      recheckGrant(await readGrant());
      await session.verifyBearer();

      // Recheck the current session before verifying the workspace and grant together.
      const current = await getEquityWorkerSession(
        signal,
        activity.checkActive,
      );
      activity.checkActive();
      if (current.status !== "authorized")
        throw new EquityLedgerReadError(current.status);
      if (
        current.companyId !== actor.companyId ||
        current.verified.user.id !== actor.userId
      ) {
        throw new EquityLedgerReadError("forbidden");
      }
      if (
        current.bearer !== session.bearer ||
        current.expiry !== session.expiry
      ) {
        throw new EquityLedgerReadError("unauthenticated");
      }
      const workspaceGrant = parse(
        shareGrant,
        await readScenarioJson(
          session,
          {
            kind: "read_equity_workspace_grant",
            byteLimit: rpcBytes,
            body: JSON.stringify({
              p_company_id: actor.companyId,
              p_actor_id: actor.userId,
              p_membership_id: actor.membershipId,
              p_membership_updated_at: actor.membershipUpdatedAt,
            }),
          },
          activity,
        ),
        "unavailable",
      );
      recheckGrant(validateGrant(workspaceGrant));
      activity.checkActive();
    },
    rpc(
      kind: ShareProcedure,
      requestId: string,
      extra?: Record<string, unknown>,
      onDispatch?: () => void,
    ) {
      return readScenarioJson(
        session,
        {
          kind,
          byteLimit: rpcBytes,
          body: JSON.stringify({
            ...extra,
            p_company_id: actor.companyId,
            p_membership_id: grant.id,
            p_membership_updated_at: grant.updated_at,
            p_request_id: requestId,
          }),
          onDispatch,
        },
        activity,
      );
    },
  };
}

type Authority = Awaited<ReturnType<typeof openAuthority>>;

async function readReceipt(
  access: Authority,
  actor: ShareActor,
  requestId: string,
) {
  const receipt = parse(
    shareReceipt,
    await access.rpc("read_scenario_share_receipt", requestId),
    "unavailable",
  );
  if (
    receipt.request.company_id !== actor.companyId ||
    receipt.request.id !== requestId ||
    (!access.isAdmin && !matchesOwner(receipt.request, actor))
  ) {
    throw new EquityLedgerReadError("unavailable");
  }
  return receipt;
}

async function readReview(
  access: Authority,
  actor: ShareActor,
  requestId: string,
) {
  const review = parse(
    storedShareRequest,
    await access.rpc("review_scenario_share", requestId),
    "unavailable",
  );
  if (
    review.company_id !== actor.companyId ||
    review.id !== requestId ||
    comparableTimestamp(review.expires_at) <=
      comparableTimestamp(new Date().toISOString())
  ) {
    throw new EquityLedgerReadError("changed");
  }
  return review;
}

/** Read the exact owner request under a current admin grant before displaying it. */
export function reviewScenarioShare(input: unknown, signal?: AbortSignal) {
  return withScenarioDeadline(signal, async (activity) => {
    const { actor, requestId } = parse(
      shareSelection,
      input,
      "invalid_request",
    );
    const access = await openAuthority(actor, "admin", activity);
    const review = await readReview(access, actor, requestId);
    await access.recheck();
    return review;
  });
}

/** Obtain audited committed metadata to display for revocation or status. */
export function readScenarioShare(input: unknown, signal?: AbortSignal) {
  return withScenarioDeadline(signal, async (activity) => {
    const { actor, requestId } = parse(
      shareSelection,
      input,
      "invalid_request",
    );
    const access = await openAuthority(actor, "manager", activity);
    const receipt = await readReceipt(access, actor, requestId);
    await access.recheck();
    return receipt;
  });
}

function matchesAttempt(
  receipt: ShareReceipt,
  { actor, confirmation }: ShareAttempt,
) {
  const { action, scope } = confirmation;
  if (!sameRequest(receipt.request, scope, action === "request")) return false;
  if (action === "request") return true;
  const decision = action === "approve" ? receipt.approval : receipt.revocation;
  return (
    decision !== null &&
    decision.actor_id === actor.userId &&
    decision.membership_id === actor.membershipId &&
    comparableTimestamp(decision.membership_updated_at) ===
      comparableTimestamp(actor.membershipUpdatedAt)
  );
}

/** Call from a trusted server handler after the actor confirms the complete scope. */
export async function recordScenarioShare(
  input: unknown,
  signal?: AbortSignal,
): Promise<Outcome> {
  let dispatched = false;
  function onDispatch() {
    dispatched = true;
  }

  try {
    return await withScenarioDeadline(signal, async (activity) => {
      const attempt = parse(shareAttempt, input, "invalid_request");
      validateAttempt(attempt);
      const { actor, confirmation } = attempt;
      const { action, scope } = confirmation;
      const requestId = scope.id;
      const requirements = {
        request: "owner",
        approve: "admin",
        revoke: "manager",
      } as const;
      const access = await openAuthority(actor, requirements[action], activity);
      let acknowledgement: StoredShareRequest | undefined;

      if (action === "request") {
        if (
          comparableTimestamp(scope.expires_at) <=
          comparableTimestamp(new Date().toISOString())
        ) {
          throw new EquityLedgerReadError("invalid_request");
        }
        await access.recheck();
        acknowledgement = parse(
          storedShareRequest,
          await access.rpc(
            "request_scenario_share",
            requestId,
            {
              p_scenario_id: scope.scenario_id,
              p_engine_version: scope.engine_version,
              p_ledger_revision: scope.ledger_revision,
              p_recipient_id: scope.recipient_id,
              p_recipient_membership_id: scope.recipient_membership_id,
              p_recipient_membership_updated_at:
                scope.recipient_membership_updated_at,
              p_expires_at: scope.expires_at,
            },
            onDispatch,
          ),
          "unavailable",
        );
        if (!sameRequest(acknowledgement, scope, true))
          throw new EquityLedgerReadError("unavailable");
      } else {
        const prior = await readReceipt(access, actor, requestId);
        if (
          !sameRequest(prior.request, scope) ||
          prior.revocation ||
          (action === "approve" && prior.approval)
        ) {
          throw new EquityLedgerReadError("changed");
        }

        if (action === "approve") {
          const review = await readReview(access, actor, requestId);
          if (!sameRequest(review, scope))
            throw new EquityLedgerReadError("changed");
          await access.recheck();
          const id = parse(
            shareId,
            await access.rpc(
              "approve_scenario_share",
              requestId,
              { p_review: review },
              onDispatch,
            ),
            "unavailable",
          );
          if (id !== requestId) throw new EquityLedgerReadError("unavailable");
        } else {
          await access.recheck();
          await access.rpc(
            "revoke_scenario_share",
            requestId,
            undefined,
            onDispatch,
          );
        }
      }

      const receipt = await readReceipt(access, actor, requestId);
      if (
        !matchesAttempt(receipt, attempt) ||
        (acknowledgement && !sameRequest(receipt.request, acknowledgement))
      ) {
        throw new EquityLedgerReadError("unavailable");
      }
      await access.recheck();
      return { status: "verified", receipt } as const;
    });
  } catch (error) {
    if (dispatched) return unknownOutcome;
    throw error;
  }
}

/** Check a past attempt with fresh authority in the same company, without dispatching a write. */
export async function recoverScenarioShare(
  input: unknown,
  signal?: AbortSignal,
): Promise<Outcome> {
  const { actor, attempt } = parse(shareRecovery, input, "invalid_request");
  validateAttempt(attempt);
  if (actor.companyId !== attempt.actor.companyId)
    throw new EquityLedgerReadError("invalid_request");

  try {
    return await withScenarioDeadline(signal, async (activity) => {
      const access = await openAuthority(actor, "manager", activity);
      const receipt = await readReceipt(
        access,
        actor,
        attempt.confirmation.scope.id,
      );
      if (!matchesAttempt(receipt, attempt)) return unknownOutcome;
      await access.recheck();
      return { status: "verified", receipt } as const;
    });
  } catch {
    return unknownOutcome;
  }
}
