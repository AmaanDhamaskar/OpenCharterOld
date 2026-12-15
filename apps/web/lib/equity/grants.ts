import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import {
  buildCapTable,
  buildOcfIndex,
  checkLedger,
  decodeProposalJsonBytes,
  type CapTable,
} from "@opencharter/equity/server";
import {
  makeVestingSchedules,
  VestingScheduleError,
  type Schedules,
} from "../../../../packages/equity/src/vesting-schedules";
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
type StockPosition = Vesting["current"][number];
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

export function originalAwardInstallments(
  scheduleAt: Schedules,
  issuance: Award["award"]["issuance"],
  asOf: string,
  expiresOn: string | undefined,
  terms: ReturnType<Snapshot["objectById"]> | null,
) {
  if (!terms || (Array.isArray(issuance.vestings) && issuance.vestings.length))
    return undefined;

  const cutoff = expiresOn && expiresOn < asOf ? expiresOn : asOf;
  try {
    return scheduleAt(issuance, cutoff).schedule.tranches.map(
      ({ date, quantity: { numerator, denominator } }) => ({
        date,
        quantity:
          denominator === 1n
            ? String(numerator)
            : `${numerator}/${denominator}`,
      }),
    );
  } catch (error) {
    if (error instanceof VestingScheduleError || error instanceof RangeError)
      return null;
    throw error;
  }
}

export function makeOriginalAwardSchedules(
  index: Snapshot,
  events: Parameters<typeof makeVestingSchedules>[2],
) {
  return makeVestingSchedules(index, new Map(), events, (sourceId) => {
    throw new VestingScheduleError({
      ok: false,
      code: "calculation_limit",
      message: "Vesting replay exceeds the supported calculation bounds.",
      sourceId,
    });
  });
}

export const vestingEvents = new Set([
  "TX_VESTING_START",
  "TX_VESTING_EVENT",
  "TX_VESTING_ACCELERATION",
]);

export function isVestingCommencementPending(
  source: Readonly<Record<string, unknown>>,
) {
  return (
    typeof source.vesting_template_id === "string" &&
    source.vesting_start_date === "9999-12-31"
  );
}

function originalGrants(
  index: Snapshot,
  table: CapTable,
  findings: readonly Finding[],
  holderName: (id: string) => string,
) {
  const vesting = table.vesting.ok ? table.vesting.value : undefined;
  const restricted = new Map(
    vesting?.originals.map((lot) => [lot.issuance.security_id, lot]),
  );
  const events = byKey(
    index.transactions.filter(({ object_type }) =>
      vestingEvents.has(object_type),
    ),
    ({ security_id }) => String(security_id),
  );
  const scheduleAt = makeOriginalAwardSchedules(index, events);
  const followUps = byKey(
    findings.filter(
      ({ code }) =>
        code === "grant_409a_review" || code === "restricted_stock_83b_review",
    ),
    ({ subjectId }) => subjectId,
  );
  const withSource = (position: Award) => ({
    ...position,
    holderName: holderName(position.award.issuance.stakeholder_id),
    parent: index.resultParentBySecurityId(position.award.issuance.security_id),
  });
  const outstanding = byKey(
    vesting?.awards.outstanding.map(withSource) ?? [],
    grantId,
  );
  const expired = byKey(vesting?.awards.expired.map(withSource) ?? [], grantId);
  const pending = byKey(
    vesting?.awards.settlements.flatMap(({ movement }) => {
      const { settlement, source, transaction, quantity } = movement;
      if (settlement.kind !== "pending") return [];
      const holderId = source.issuance.stakeholder_id;
      return [
        {
          grantId: source.originalIssuance.security_id,
          transactionId: transaction.id,
          holderId,
          holderName: holderName(holderId),
          quantity,
          settlesOn: settlement.date,
        },
      ];
    }) ?? [],
    (settlement) => settlement.grantId,
  );
  const grants = [];

  for (const transaction of index.transactions) {
    if (typeof transaction.security_id !== "string") continue;
    const { security_id: id } = transaction;
    const security = index.securityById(id);
    if (!security || security.issuance.id !== transaction.id) continue;
    const { issuance, kind } = security;
    const stock = restricted.get(issuance.security_id);
    const parent = index.resultParentBySecurityId(id);
    if (kind === "stock") {
      const isOriginal = vesting
        ? stock !== undefined
        : !parent && issuance.issuance_type === "RSA";
      if (!isOriginal) continue;
    } else if (kind !== "compensation" || parent) {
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
    const expiresOn =
      kind === "compensation" && typeof issuance.expiration_date === "string"
        ? issuance.expiration_date
        : undefined;
    grants.push({
      issuance,
      expiresOn,
      kind,
      stock,
      planId:
        typeof source.stock_plan_id === "string" ? source.stock_plan_id : null,
      originalGranteeName: holderName(issuance.stakeholder_id),
      scheduleSource: source,
      terms,
      commencementPending: isVestingCommencementPending(source),
      awardInstallments:
        kind === "compensation"
          ? originalAwardInstallments(
              scheduleAt,
              issuance,
              index.asOf,
              expiresOn,
              terms,
            )
          : undefined,
      events: events.get(sourceSecurity) ?? [],
      outstanding: outstanding.get(issuance.security_id) ?? [],
      expired: expired.get(issuance.security_id) ?? [],
      pending: pending.get(issuance.security_id) ?? [],
      followUps: followUps.get(issuance.id) ?? [],
    });
  }
  return grants.sort(
    (left, right) =>
      left.originalGranteeName.localeCompare(right.originalGranteeName) ||
      left.issuance.stakeholder_id.localeCompare(right.issuance.stakeholder_id),
  );
}

function stockPosition(
  entry: StockPosition,
  index: Snapshot,
  holderName: (id: string) => string,
) {
  const { position, originAllocation, vesting } = entry;
  const sourceIds = new Set<string>([position.issuance.id]);
  if (position.parent) sourceIds.add(position.parent.id);
  if (position.split) sourceIds.add(position.split.id);
  if (originAllocation.kind === "unresolved") {
    for (const id of originAllocation.unresolvedMovementIds) sourceIds.add(id);
  }
  if (vesting.kind === "unresolved") sourceIds.add(vesting.sourceId);

  return {
    ...entry,
    holderName: holderName(position.stakeholderId),
    sources: [...sourceIds].flatMap((id) => {
      const source = index.objectById(id);
      return source && typeof source.date === "string"
        ? [{ id, date: source.date, type: source.object_type }]
        : [];
    }),
  };
}

function grantId({ award }: Award) {
  return award.originalIssuance.security_id;
}

export type Grant = ReturnType<typeof originalGrants>[number];
export type GrantAward = Grant["outstanding"][number];
export type GrantStock = RestrictedStock;
export type CurrentGrantStock = ReturnType<typeof stockPosition>;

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
    const { plans, vesting, stakeholders } = table.value;
    const holders = new Map<string, string>(
      stakeholders.map(({ id, legalName }) => [id, legalName]),
    );
    const holderName = (id: string) => holders.get(id) ?? "Unnamed holder";
    const grants = originalGrants(
      index.value,
      table.value,
      checks.value.findings,
      holderName,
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
      currentStock: vesting.ok
        ? vesting.value.current.map((entry) =>
            stockPosition(entry, index.value, holderName),
          )
        : [],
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
