import { isDeepStrictEqual } from "node:util";
import { exactShareText } from "./ledger-check-capacity.ts";
import { compareText } from "./ocf/replay-order.ts";
import type { OcfIssuance } from "./ocf/relationship-types.ts";
import type { PostingReplay } from "./posting-preview.ts";

function identity(issuance: OcfIssuance) {
  return {
    id: issuance.security_id,
    issuanceId: issuance.id,
    holderId: issuance.stakeholder_id,
  };
}

function positions({ instruments, vesting, warrants }: PostingReplay) {
  const stockVesting = new Map(
    vesting.current.map(({ position, vesting }) => [
      position.securityId,
      vesting,
    ]),
  );
  const stock = instruments.stock.positions.map(
    ({ issuance, stockClassId, quantity }) => {
      const restriction = stockVesting.get(issuance.security_id);
      return {
        ...identity(issuance),
        kind: "stock",
        stockClassId,
        shares: String(quantity),
        vesting:
          restriction?.kind === "resolved"
            ? Object.freeze({
                kind: "resolved",
                vestedShares: exactShareText(restriction.vestedQuantity),
                unvestedShares: exactShareText(restriction.unvestedQuantity),
              } as const)
            : restriction && Object.freeze({ ...restriction }),
      } as const;
    },
  );
  return [
    ...stock,
    ...(["outstanding", "expired"] as const).flatMap((status) =>
      vesting.awards[status].map((position) => {
        return {
          ...identity(position.award.issuance),
          kind: position.award.kind,
          stockClassId: position.award.stockClassId,
          stockPlanId: position.award.stockPlanId,
          shares: String(position.award.quantity),
          vestedShares: exactShareText(position.vestedQuantity),
          unvestedShares: exactShareText(position.unvestedQuantity),
          exercisableShares: String(position.exercisableQuantity),
          releasableShares: String(position.releasableQuantity),
          status,
        } as const;
      }),
    ),
    ...instruments.convertibles.outstanding.map(({ issuance, principal }) => {
      return {
        ...identity(issuance),
        kind: "convertible",
        principal: exactShareText(principal.amount),
        currency: principal.currency,
      } as const;
    }),
    ...(["outstanding", "expired"] as const).flatMap((status) =>
      warrants[status].map(({ issuance, quantity, targetStockClassId }) => {
        return {
          ...identity(issuance),
          kind: "warrant",
          stockClassId: targetStockClassId,
          quantity: Object.freeze(
            quantity.kind === "exact"
              ? { kind: "exact" as const, shares: String(quantity.shares) }
              : { ...quantity },
          ),
          status,
        } as const;
      }),
    ),
  ];
}

function plans(replay: PostingReplay) {
  return replay.plans.map((item) => ({
    id: item.plan.id,
    authorizedShares: String(item.authorized),
    committedShares: String(item.committed),
    availableShares: String(item.available),
    sourceId: item.authorizationSourceId,
  }));
}

type Terms = ReturnType<
  PostingReplay["instruments"]["stock"]["history"]["issuerAt"]
>;

function authorization(id: string, term: NonNullable<Terms>) {
  return {
    id,
    kind: term.kind,
    sourceId: term.sourceId,
    authorizedShares: "shares" in term ? exactShareText(term.shares) : null,
  };
}

function authorizations(replay: PostingReplay) {
  const { history } = replay.instruments.stock;
  const issuer = history.issuerAt();
  const classes = history.snapshot.records.flatMap(({ id, object_type }) => {
    if (object_type !== "STOCK_CLASS") return [];
    const terms = history.stockClassAt(id);
    return terms ? [authorization(id, terms.authorization)] : [];
  });
  return issuer
    ? [authorization(history.snapshot.issuer!.id, issuer), ...classes]
    : classes;
}

function changes<T extends { readonly id: string }>(
  before: readonly T[],
  after: readonly T[],
) {
  const prior = new Map<string, T>(before.map((item) => [item.id, item]));
  const next = new Map<string, T>(after.map((item) => [item.id, item]));
  const ids = [...new Set([...prior.keys(), ...next.keys()])].sort(compareText);
  return Object.freeze(
    ids.flatMap((id) => {
      const left = prior.get(id) ?? null;
      const right = next.get(id) ?? null;
      if (isDeepStrictEqual(left, right)) return [];
      return [
        Object.freeze({
          id,
          before: left && Object.freeze(left),
          after: right && Object.freeze(right),
        }),
      ];
    }),
  );
}

export function postingEffects(
  before: PostingReplay | undefined,
  after: PostingReplay,
) {
  return Object.freeze({
    securities: changes(before ? positions(before) : [], positions(after)),
    plans: changes(before ? plans(before) : [], plans(after)),
    authorizations: changes(
      before ? authorizations(before) : [],
      authorizations(after),
    ),
  });
}
