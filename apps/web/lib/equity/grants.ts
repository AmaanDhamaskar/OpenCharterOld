import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import {
  buildCapTable,
  buildOcfIndex,
  checkLedger,
  decodeProposalJsonBytes,
  type CapTable,
} from "@opencharter/equity/server";
import { getSessionUser } from "../auth/session";
import {
  EquityLedgerReadError,
  readBoundEquityLedgerWithEvidence,
} from "./ledger-read";

type Snapshot = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];
type Vesting = Extract<CapTable["vesting"], { ok: true }>["value"];
type Award = Vesting["awards"]["outstanding"][number];
type RestrictedStock = Vesting["originals"][number];
type Finding = Extract<
  ReturnType<typeof checkLedger>,
  { ok: true }
>["value"]["findings"][number];

function byKey<T, K>(items: readonly T[], key: (item: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const id = key(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

const vestingEvents = new Set([
  "TX_VESTING_START",
  "TX_VESTING_EVENT",
  "TX_VESTING_ACCELERATION",
]);

function originalGrants(
  index: Snapshot,
  table: CapTable,
  findings: readonly Finding[],
) {
  const vesting = table.vesting.ok ? table.vesting.value : undefined;
  const outstanding = byKey(vesting?.awards.outstanding ?? [], grantId);
  const expired = byKey(vesting?.awards.expired ?? [], grantId);
  const restricted = new Map(
    vesting?.originals.map((lot) => [lot.issuance.security_id, lot]),
  );
  const pending = byKey(
    vesting?.awards.settlements.filter(
      ({ movement }) => movement.settlement.kind === "pending",
    ) ?? [],
    ({ movement }) => movement.source.originalIssuance.security_id,
  );
  const events = byKey(
    index.transactions.filter(({ object_type }) =>
      vestingEvents.has(object_type),
    ),
    ({ security_id }) => String(security_id),
  );
  const followUps = byKey(
    findings.filter(
      ({ code }) =>
        code === "grant_409a_review" || code === "restricted_stock_83b_review",
    ),
    ({ subjectId }) => subjectId,
  );
  const holders = new Map<string, string>(
    table.stakeholders.map(({ id, legalName }) => [id, legalName]),
  );
  const grants = [];

  for (const transaction of index.transactions) {
    if (typeof transaction.security_id !== "string") continue;
    const { security_id: id } = transaction;
    const security = index.securityById(id);
    if (!security || security.issuance.id !== transaction.id) continue;
    const { issuance, kind } = security;
    const stock = restricted.get(issuance.security_id);
    if (kind === "stock") {
      if (!stock && issuance.issuance_type !== "RSA") continue;
    } else if (kind !== "compensation" || index.resultParentBySecurityId(id)) {
      continue;
    }

    // An early-exercised lot takes its terms from the original award.
    const source = stock?.schedule
      ? (index.objectById(stock.schedule.issuanceId) ?? issuance)
      : issuance;
    const termsId = source.vesting_template_id ?? source.vesting_terms_id;
    const terms =
      typeof termsId === "string" ? index.objectById(termsId) : undefined;
    const sourceSecurity =
      typeof source.security_id === "string" ? source.security_id : id;
    grants.push({
      issuance,
      kind,
      stock,
      planId:
        typeof source.stock_plan_id === "string" ? source.stock_plan_id : null,
      holderName: holders.get(issuance.stakeholder_id) ?? "Unnamed holder",
      scheduleSource: source,
      terms,
      events: events.get(sourceSecurity) ?? [],
      outstanding: outstanding.get(issuance.security_id) ?? [],
      expired: expired.get(issuance.security_id) ?? [],
      pending: pending.get(issuance.security_id) ?? [],
      followUps: followUps.get(issuance.id) ?? [],
    });
  }
  return grants.sort(
    (left, right) =>
      left.holderName.localeCompare(right.holderName) ||
      left.issuance.stakeholder_id.localeCompare(right.issuance.stakeholder_id),
  );
}

function grantId({ award }: Award) {
  return award.originalIssuance.security_id;
}

export type Grant = ReturnType<typeof originalGrants>[number];
export type GrantAward = Award;
export type GrantStock = RestrictedStock;

export async function readGrantReview(companyId: string, asOf: string) {
  try {
    const user = await getSessionUser();
    if (user?.is_anonymous !== false) return { status: "unavailable" } as const;
    const { snapshot, selection } = await readBoundEquityLedgerWithEvidence(
      { mode: "initial", companyId, userId: user.id },
      decodeProposalJsonBytes,
    );
    if (
      !getEquityPermissions({
        role: selection.role,
        workspace_scopes: selection.workspaceScopes,
      }).canReadLedger
    )
      return { status: "unavailable" } as const;
    const { revision } = selection;
    if (snapshot.objects.length === 0 && snapshot.postedEvidence.length === 0)
      return { status: "empty", revision } as const;

    const records = snapshot.objects.map(({ payload }) => payload);
    const checks = checkLedger(snapshot, asOf);
    const table = buildCapTable(records, asOf, "include-available-reserves");
    const index = buildOcfIndex(records, asOf);
    if (!checks.ok || !table.ok || !index.ok)
      return { status: "unavailable" } as const;

    const evidence = new Map(
      snapshot.postedEvidence.flatMap((entry) =>
        index.value.objectById(entry.transaction_id)
          ? [[entry.transaction_id, entry] as const]
          : [],
      ),
    );
    const { plans, vesting } = table.value;
    const grants = originalGrants(
      index.value,
      table.value,
      checks.value.findings,
    );
    const byPlan = byKey(grants, ({ planId }) => planId);
    const planIds = new Set<string>(
      plans.ok ? plans.value.map(({ plan }) => plan.id) : [],
    );
    return {
      status: "ready",
      revision,
      plans,
      vestingAvailable: vesting.ok,
      byPlan,
      otherGrants: grants.filter(
        ({ planId }) => planId === null || !planIds.has(planId),
      ),
      evidence,
    } as const;
  } catch (error) {
    if (!(error instanceof EquityLedgerReadError)) throw error;
    return { status: "unavailable" } as const;
  }
}

export type GrantReview = Extract<
  Awaited<ReturnType<typeof readGrantReview>>,
  { status: "ready" }
>;
export type GrantEvidence = GrantReview["evidence"];
