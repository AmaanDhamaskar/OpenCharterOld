import { isDeepStrictEqual } from "node:util";
import { collectDilutedPositions } from "./diluted-positions.ts";
import { exactShareText } from "./ledger-check-capacity.ts";
import { compareText } from "./ocf/replay-order.ts";
import { recordField, textField } from "./ocf/relationship-types.ts";
import type { OcfIssuance } from "./ocf/relationship-types.ts";
import type { PostingReplay } from "./posting-preview.ts";

function identity(issuance: OcfIssuance) {
  return {
    id: issuance.security_id,
    issuanceId: issuance.id,
    holderId: issuance.stakeholder_id,
  };
}

type History = PostingReplay["instruments"]["stock"]["history"];
type StockClassTerms = NonNullable<ReturnType<History["stockClassAt"]>>;
type Mechanism = NonNullable<StockClassTerms["ratioAdjustment"]>;

function conversionMechanism(term: Mechanism) {
  const price = recordField(term.original, "conversion_price");
  return Object.freeze({
    sourceId: term.sourceId,
    effectiveDate: term.effectiveDate ?? null,
    ratio: exactShareText(term.ratio),
    rounding: term.rounding,
    price: price
      ? Object.freeze({
          amount: textField(price, "amount")!,
          currency: textField(price, "currency")!,
        })
      : null,
  });
}

function classConversions(replay: PostingReplay) {
  const { history } = replay.instruments.stock;
  return history.snapshot.records.flatMap(({ id, object_type }) => {
    if (object_type !== "STOCK_CLASS") return [];
    const terms = history.stockClassAt(id);
    if (!terms) return [];
    const { initialConversionRights, ratioAdjustment } = terms;
    if (!initialConversionRights.length && !ratioAdjustment) return [];
    const rights = initialConversionRights.map((right) => {
      const { targetClassId } = right;
      const current = targetClassId
        ? history.conversionAt(id, targetClassId)
        : { kind: "target-unspecified" as const };
      return Object.freeze({
        targetClassId: targetClassId ?? null,
        futureRound: right.futureRound ?? null,
        initial: conversionMechanism(right.mechanism),
        current:
          current.kind === "resolved"
            ? Object.freeze({
                kind: current.kind,
                mechanism: conversionMechanism(current.mechanism),
              })
            : Object.freeze({ kind: current.kind }),
      });
    });
    return [
      {
        id,
        rights: Object.freeze(rights),
        ratioAdjustment: ratioAdjustment
          ? conversionMechanism(ratioAdjustment)
          : null,
      },
    ];
  });
}

type DilutedEntry = ReturnType<
  typeof collectDilutedPositions
>["entries"][number];

function reportingConversion(quantity?: DilutedEntry["reportingQuantity"]) {
  if (!quantity) return null;
  if (quantity.kind === "unavailable") {
    return Object.freeze({
      kind: quantity.kind,
      reason: quantity.reason,
      targetClassId:
        "targetClassId" in quantity ? quantity.targetClassId : null,
    });
  }
  if (!quantity.mechanism) return null;
  return Object.freeze({
    kind: quantity.kind,
    basisClassId: quantity.basisClassId,
    equivalent: exactShareText(quantity.equivalent),
    roundedShares: String(quantity.roundedShares),
    mechanism: conversionMechanism(quantity.mechanism),
  });
}

function warrantPosition({
  issuance,
  targetStockClassId,
  quantity,
}: PostingReplay["warrants"]["outstanding"][number]) {
  return {
    ...identity(issuance),
    kind: "warrant",
    stockClassId: targetStockClassId,
    quantity: Object.freeze(
      quantity.kind === "exact"
        ? { kind: "exact" as const, shares: String(quantity.shares) }
        : { ...quantity },
    ),
  } as const;
}

function positions({
  instruments,
  plans,
  vesting,
  warrants,
  unresolvedWarrants,
}: PostingReplay) {
  const { entries, conversionBasis } = collectDilutedPositions(instruments, {
    awardVesting: { ok: true, value: vesting.awards },
    plans: { ok: true, value: plans },
    warrants: { ok: true, value: warrants },
  });
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  const stockVesting = new Map(
    vesting.current.map(({ position, vesting }) => [
      position.securityId,
      vesting,
    ]),
  );
  const stock = conversionBasis.positions.map(
    ({ position, quantity: converted }) => {
      const { issuance, stockClassId, quantity } = position;
      const restriction = stockVesting.get(issuance.security_id);
      return {
        ...identity(issuance),
        kind: "stock",
        stockClassId,
        shares: String(quantity),
        conversion: reportingConversion(converted),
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
  const securities = [
    ...stock,
    ...(["outstanding", "expired"] as const).flatMap((status) =>
      vesting.awards[status].map((position) => {
        return {
          ...identity(position.award.issuance),
          kind: position.award.kind,
          stockClassId: position.award.stockClassId,
          stockPlanId: position.award.stockPlanId,
          shares: String(position.award.quantity),
          conversion: reportingConversion(
            entriesById.get(position.award.issuance.id)?.reportingQuantity,
          ),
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
      warrants[status].map((position) => ({
        ...warrantPosition(position),
        conversion: reportingConversion(
          entriesById.get(position.issuance.id)?.reportingQuantity,
        ),
        status,
      })),
    ),
    ...unresolvedWarrants.map(({ position, settlementDate }) => ({
      ...warrantPosition(position),
      conversion: null,
      status: "settlement-unresolved" as const,
      settlementDate,
    })),
  ];
  const planPositions = plans.map((item) => {
    const entry = entriesById.get(item.plan.id);
    return {
      id: item.plan.id,
      authorizedShares: String(item.authorized),
      committedShares: String(item.committed),
      availableShares: String(item.available),
      availableStockClassId: entry?.stockClassId ?? null,
      availableConversion: reportingConversion(entry?.reportingQuantity),
      sourceId: item.authorizationSourceId,
    };
  });
  return { securities, plans: planPositions };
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
  const priorPositions = before && positions(before);
  const nextPositions = positions(after);
  return Object.freeze({
    securities: changes(
      priorPositions?.securities ?? [],
      nextPositions.securities,
    ),
    plans: changes(priorPositions?.plans ?? [], nextPositions.plans),
    stockClassConversions: changes(
      before ? classConversions(before) : [],
      classConversions(after),
    ),
    authorizations: changes(
      before ? authorizations(before) : [],
      authorizations(after),
    ),
  });
}
