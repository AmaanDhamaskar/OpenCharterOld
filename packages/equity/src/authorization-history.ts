import { compareText } from "./ocf/replay-order.ts";
import { textField } from "./ocf/relationship-types.ts";
import { replayStock } from "./stock-replay.ts";
import type { StockQuantityChange } from "./stock-replay.ts";

type StockReplay = Extract<
  ReturnType<typeof replayStock>,
  { ok: true }
>["value"];
type Authorization = NonNullable<
  ReturnType<StockReplay["history"]["issuerAt"]>
>;

type QuantityEvidence = {
  readonly date: string;
  readonly sourceIds: readonly string[];
};

type Observation = {
  readonly date: string;
  readonly outstanding: bigint;
  readonly authorization: Authorization;
  readonly quantityEvidence: QuantityEvidence | undefined;
  readonly excess:
    { readonly numerator: bigint; readonly denominator: bigint } | undefined;
};

type Breach = {
  readonly first: Observation;
  readonly resolution: Observation | undefined;
};

type ScopeHistory = {
  readonly id: string;
  readonly cutoff: Observation;
  readonly breaches: readonly Breach[];
};

function scope(id: string) {
  let outstanding = 0n;
  let quantityEvidence: QuantityEvidence | undefined;
  let firstBreach: Observation | undefined;
  const breaches: Breach[] = [];

  function observe(date: string, authorization: Authorization): Observation {
    let excess: Observation["excess"];
    if (authorization.kind === "limited") {
      const { numerator, denominator } = authorization.shares;
      // The aggregate can exceed ExactValue's per-position component bound.
      // Subtracting from a whole count preserves the limit's reduced denominator.
      const difference = outstanding * denominator - numerator;
      excess = Object.freeze(
        difference > 0n
          ? { numerator: difference, denominator }
          : { numerator: 0n, denominator: 1n },
      );
    }
    return Object.freeze({
      date,
      outstanding,
      authorization,
      quantityEvidence,
      excess,
    });
  }

  return {
    change(date: string, delta: bigint, sourceIds: readonly string[]) {
      outstanding += delta;
      quantityEvidence = Object.freeze({ date, sourceIds });
    },
    reconcile(date: string, authorization: Authorization) {
      const closing = observe(date, authorization);
      if (closing.excess && closing.excess.numerator > 0n) {
        firstBreach ??= closing;
      } else if (firstBreach) {
        breaches.push(
          Object.freeze({ first: firstBreach, resolution: closing }),
        );
        firstBreach = undefined;
      }
    },
    finish(date: string, authorization: Authorization): ScopeHistory {
      if (firstBreach)
        breaches.push(
          Object.freeze({ first: firstBreach, resolution: undefined }),
        );
      return Object.freeze({
        id,
        cutoff: observe(date, authorization),
        breaches: Object.freeze(breaches),
      });
    },
  };
}

/** Reuse a checked stock replay for the same revision and cutoff. */
export function reconcileAuthorizationHistory({
  history,
  quantityChanges,
}: StockReplay) {
  const { asOf, snapshot } = history;
  const issuerRecord = snapshot.issuer;
  if (!issuerRecord)
    return Object.freeze({ issuer: undefined, classes: Object.freeze([]) });

  const issuer = scope(issuerRecord.id);
  const classes = new Map<string, ReturnType<typeof scope>>();
  for (const record of snapshot.records) {
    if (record.object_type === "STOCK_CLASS")
      classes.set(record.id, scope(record.id));
  }

  const days = new Map<
    string,
    {
      issuerAdjustment: boolean;
      classes: Map<string, StockQuantityChange | undefined>;
    }
  >();
  function dayAt(date: string) {
    let day = days.get(date);
    if (!day) {
      day = { issuerAdjustment: false, classes: new Map() };
      days.set(date, day);
    }
    return day;
  }
  for (const change of quantityChanges) {
    dayAt(change.date).classes.set(change.stockClassId, change);
  }
  for (const transaction of snapshot.transactions) {
    if (transaction.object_type === "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT") {
      dayAt(transaction.date).issuerAdjustment = true;
    } else if (
      transaction.object_type === "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT"
    ) {
      const day = dayAt(transaction.date);
      const id = textField(transaction, "stock_class_id")!;
      if (!day.classes.has(id)) day.classes.set(id, undefined);
    }
  }

  for (const date of [...days.keys()].sort(compareText)) {
    const day = days.get(date)!;
    let issuerDelta = 0n;
    const issuerSourceIds = new Set<string>();
    for (const [id, change] of day.classes) {
      const stockClass = classes.get(id)!;
      if (change) {
        stockClass.change(date, change.delta, change.sourceIds);
        issuerDelta += change.delta;
        for (const sourceId of change.sourceIds) issuerSourceIds.add(sourceId);
      }
      stockClass.reconcile(
        date,
        history.stockClassAt(id, { date })!.authorization,
      );
    }
    if (issuerDelta !== 0n) {
      issuer.change(
        date,
        issuerDelta,
        Object.freeze([...issuerSourceIds].sort(compareText)),
      );
    }
    if (issuerDelta !== 0n || day.issuerAdjustment) {
      issuer.reconcile(date, history.issuerAt({ date })!);
    }
  }

  return Object.freeze({
    issuer: issuer.finish(asOf, history.issuerAt()!),
    classes: Object.freeze(
      [...classes].map(([id, stockClass]) =>
        stockClass.finish(asOf, history.stockClassAt(id)!.authorization),
      ),
    ),
  });
}

/** Check outstanding shares against closing civil-date limits on one ledger revision. */
export function buildAuthorizationHistory(input: unknown, asOf: string) {
  const stock = replayStock(input, asOf);
  if (!stock.ok) return stock;
  return {
    ok: true,
    value: reconcileAuthorizationHistory(stock.value),
  } as const;
}
