import { reconcileAuthorizationHistory } from "./authorization-history.ts";
import { compareText } from "./ocf/replay-order.ts";
import type { replayPlans } from "./plan-replay.ts";

type AuthorizationHistory = ReturnType<typeof reconcileAuthorizationHistory>;
type Observation = NonNullable<AuthorizationHistory["issuer"]>["cutoff"];
type Plan = Extract<
  ReturnType<typeof replayPlans>,
  { ok: true }
>["value"][number];
type PlanDay = Plan["history"][number];

export function exactShareText({
  numerator,
  denominator,
}: {
  numerator: bigint;
  denominator: bigint;
}): string {
  return denominator === 1n
    ? numerator.toString()
    : `${numerator}/${denominator}`;
}

export function checkSourceIds(...ids: readonly (string | undefined)[]) {
  return Object.freeze(
    [...new Set(ids.filter((id) => id !== undefined))].sort(compareText),
  );
}

function authorizationAt(
  id: string,
  scope: "issuer" | "class",
  at: Observation,
) {
  const { date, outstanding, authorization, quantityEvidence, excess } = at;
  return Object.freeze({
    date,
    scope,
    outstandingShares: outstanding.toString(),
    authorizationKind: authorization.kind,
    authorizedShares:
      authorization.kind === "limited"
        ? exactShareText(authorization.shares)
        : null,
    excessShares: excess ? exactShareText(excess) : null,
    authorizationSourceId: authorization.sourceId,
    authorizationDate: authorization.effectiveDate ?? null,
    quantityDate: quantityEvidence?.date ?? null,
    sourceIds: checkSourceIds(
      id,
      authorization.sourceId,
      ...(quantityEvidence?.sourceIds ?? []),
    ),
  });
}

type AuthorizationCalculation = ReturnType<typeof authorizationAt>;

function authorizationFinding(
  subjectId: string,
  calculation: AuthorizationCalculation,
  start: AuthorizationCalculation | null,
) {
  const unknown = calculation.authorizationKind === "unknown";
  return Object.freeze({
    code: unknown ? "authorization_unknown" : "authorized_share_limit_exceeded",
    severity: unknown ? "review" : "warning",
    date: calculation.date,
    subjectId,
    sourceIds: checkSourceIds(
      ...calculation.sourceIds,
      ...(start?.sourceIds ?? []),
    ),
    calculation,
    start,
    nextStep: unknown
      ? "Locate the applicable authorization record and verify the share limit."
      : "Reconcile outstanding shares with the authorization record.",
  } as const);
}

export function checkAuthorizations(history: AuthorizationHistory) {
  const findings: ReturnType<typeof authorizationFinding>[] = [];
  const historical: {
    finding: ReturnType<typeof authorizationFinding>;
    closing: AuthorizationCalculation;
    status: "resolved" | "unconfirmed";
  }[] = [];

  for (const row of [history.issuer, ...history.classes]) {
    if (!row) continue;
    const scope = row === history.issuer ? "issuer" : "class";
    const cutoff = authorizationAt(row.id, scope, row.cutoff);
    if (cutoff.authorizationKind === "unknown") {
      findings.push(authorizationFinding(row.id, cutoff, null));
    }
    for (const { first, resolution } of row.breaches) {
      const start = authorizationAt(row.id, scope, first);
      if (resolution) {
        const closing = authorizationAt(row.id, scope, resolution);
        historical.push(
          Object.freeze({
            finding: authorizationFinding(row.id, start, start),
            closing,
            status:
              closing.authorizationKind === "unknown"
                ? "unconfirmed"
                : "resolved",
          }),
        );
      } else {
        findings.push(authorizationFinding(row.id, cutoff, start));
      }
    }
  }
  return { findings, historical };
}

function planAt(planId: string, day: PlanDay) {
  const sourceIds = [planId, day.authorizationSourceId];
  for (const change of day.changes) {
    sourceIds.push(change.source.id);
    if (change.kind === "split") sourceIds.push(...change.splitSourceIds);
    if (change.kind === "return") {
      sourceIds.push(change.issuance.id, change.disposal.id);
      if (change.originalGrant) sourceIds.push(change.originalGrant.id);
    }
  }
  return Object.freeze({
    date: day.date,
    authorizedShares: day.authorized.toString(),
    chargedShares: day.charged.toString(),
    returnedShares: day.returned.toString(),
    committedShares: day.committed.toString(),
    availableShares: day.available.toString(),
    overdrawnShares: (day.available < 0n ? -day.available : 0n).toString(),
    authorizationSourceId: day.authorizationSourceId,
    sourceIds: checkSourceIds(...sourceIds),
  });
}

type PlanCalculation = ReturnType<typeof planAt>;

function poolFinding(
  subjectId: string,
  date: string,
  calculation: PlanCalculation,
  start: PlanCalculation,
) {
  return Object.freeze({
    code: "plan_pool_overdrawn",
    severity: "warning",
    date,
    subjectId,
    sourceIds: checkSourceIds(...calculation.sourceIds, ...start.sourceIds),
    calculation,
    start,
    nextStep: "Reconcile the plan reserve, commitments and recorded returns.",
  } as const);
}

export function checkPools(plans: readonly Plan[], asOf: string) {
  const findings: ReturnType<typeof poolFinding>[] = [];
  const historical: {
    finding: ReturnType<typeof poolFinding>;
    closing: PlanCalculation;
    status: "resolved";
  }[] = [];

  for (const plan of plans) {
    if (!plan.firstOverdraw) continue;
    const id = plan.plan.id;
    let start: PlanCalculation | undefined;
    for (const day of plan.history) {
      if (day.available < 0n) {
        start ??= planAt(id, day);
      } else if (start) {
        historical.push(
          Object.freeze({
            finding: poolFinding(id, start.date, start, start),
            closing: planAt(id, day),
            status: "resolved",
          }),
        );
        start = undefined;
      }
    }
    const last = plan.history.at(-1);
    if (start && last) {
      findings.push(poolFinding(id, asOf, planAt(id, last), start));
    }
  }
  return { findings, historical };
}
