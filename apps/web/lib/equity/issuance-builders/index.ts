import "server-only";

import { buildOcfIndex, decodeOcfJsonBytes } from "@opencharter/equity/server";
import { validateOcfObject } from "@opencharter/equity/validation";
import { types } from "node:util";
import type { readEquityLedger } from "../ledger-read";
import { issuanceBatch, type IssuanceInput } from "./input";
import { date } from "./terms";

export type { NativeIssuanceDraft } from "./input";

type VerifiedLedger = Awaited<ReturnType<typeof readEquityLedger>>;

const messages = {
  invalid_input: "The Equity issuance details are invalid.",
  changed: "The Equity ledger selection changed. Reload it before continuing.",
  invalid_references:
    "The Equity issuance does not match the ledger and batch.",
} as const;

export class EquityIssuanceError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "EquityIssuanceError";
  }
}

const draftByteLimit = 256 * 1024;
const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);

export function readNativeIssuanceDraft(bytes: Uint8Array) {
  if (
    !types.isUint8Array(bytes) ||
    Reflect.get(typedArrayPrototype, "byteLength", bytes) > draftByteLimit
  ) {
    throw new EquityIssuanceError("invalid_input");
  }
  const decoded = decodeOcfJsonBytes(bytes);
  if (!decoded.ok) throw new EquityIssuanceError("invalid_input");
  const result = issuanceBatch.safeParse(decoded.value);
  if (!result.success) throw new EquityIssuanceError("invalid_input");
  return result.data;
}

const objectTypes = {
  common: "TX_STOCK_ISSUANCE",
  preferred: "TX_STOCK_ISSUANCE",
  rsa: "TX_STOCK_ISSUANCE",
  option: "TX_EQUITY_COMPENSATION_ISSUANCE",
  warrant: "TX_WARRANT_ISSUANCE",
  safe: "TX_CONVERTIBLE_ISSUANCE",
  note: "TX_CONVERTIBLE_ISSUANCE",
} as const;

function buildIssuance(input: IssuanceInput) {
  switch (input.kind) {
    case "common":
    case "preferred":
    case "rsa": {
      const { kind, ...fields } = input;
      return {
        ...fields,
        object_type: objectTypes[kind],
        ...(kind === "rsa" ? { issuance_type: "RSA" } : {}),
      };
    }
    case "option": {
      const { kind, ...fields } = input;
      if (
        (fields.expiration_date !== null &&
          fields.expiration_date < fields.date) ||
        (fields.vesting_template_id !== undefined &&
          fields.vesting_terms_id !== undefined) ||
        (fields.vesting_template_id === undefined) !==
          (fields.vesting_start_date === undefined)
      ) {
        throw new EquityIssuanceError("invalid_input");
      }
      return {
        ...fields,
        object_type: objectTypes[kind],
        compensation_type: "OPTION",
      };
    }
    case "warrant": {
      const { kind, stock_class_id, exercise_trigger, ...fields } = input;
      const expiration = fields.warrant_expiration_date;
      if (
        (expiration !== undefined && expiration < fields.date) ||
        (exercise_trigger.type === "ELECTIVE_IN_RANGE" &&
          (exercise_trigger.start_date < fields.date ||
            exercise_trigger.end_date < exercise_trigger.start_date ||
            (expiration !== undefined &&
              exercise_trigger.end_date > expiration)))
      ) {
        throw new EquityIssuanceError("invalid_input");
      }
      return {
        ...fields,
        object_type: objectTypes[kind],
        quantity_source: "INSTRUMENT_FIXED",
        exercise_triggers: [
          {
            ...exercise_trigger,
            conversion_right: {
              type: "WARRANT_CONVERSION_RIGHT",
              converts_to_stock_class_id: stock_class_id,
              conversion_mechanism: {
                type: "FIXED_AMOUNT_CONVERSION",
                converts_to_quantity: fields.quantity,
              },
            },
          },
        ],
      };
    }
    case "safe":
    case "note": {
      const { kind, ...fields } = input;
      for (const trigger of fields.conversion_triggers) {
        const mechanism = trigger.conversion_right.conversion_mechanism;
        if (
          (kind === "safe") !== (mechanism.type === "SAFE_CONVERSION") ||
          (mechanism.conversion_valuation_cap !== undefined &&
            mechanism.conversion_valuation_cap.currency !==
              fields.investment_amount.currency) ||
          (trigger.type === "AUTOMATIC_ON_DATE" &&
            trigger.trigger_date < fields.date) ||
          (trigger.type === "ELECTIVE_IN_RANGE" &&
            (trigger.start_date < fields.date ||
              trigger.end_date < trigger.start_date))
        ) {
          throw new EquityIssuanceError("invalid_input");
        }
      }
      return {
        ...fields,
        object_type: objectTypes[kind],
        convertible_type: kind === "safe" ? "SAFE" : "NOTE",
      };
    }
  }
}

/** Build one T77 native source against a trusted T80 snapshot. */
export function buildNativeIssuanceBytes(
  ledger: VerifiedLedger,
  asOf: string,
  draftBytes: Uint8Array,
): Uint8Array {
  const draft = readNativeIssuanceDraft(draftBytes);
  if (
    draft.companyId !== ledger.companyId ||
    draft.revision !== ledger.revision
  )
    throw new EquityIssuanceError("changed");
  if (!date.safeParse(asOf).success)
    throw new EquityIssuanceError("invalid_input");

  const proposed = [
    ...draft.issuances.map(buildIssuance),
    ...draft.financings.map((fields) => ({
      ...fields,
      object_type: "FINANCING",
    })),
  ];
  if (
    proposed.some(
      (record) => record.date > asOf || !validateOcfObject(record).ok,
    )
  )
    throw new EquityIssuanceError("invalid_input");

  const retained = ledger.objects.map(({ payload }) => payload);
  const result = buildOcfIndex([...retained, ...proposed], asOf);
  if (!result.ok || !result.value.issuer)
    throw new EquityIssuanceError("invalid_references");
  const { objectById, issuer } = result.value;
  const formation = issuer.formation_date;
  if (
    typeof formation === "string" &&
    proposed.some((record) => record.date < formation)
  ) {
    throw new EquityIssuanceError("invalid_references");
  }

  function requireClass(
    id: string,
    effectiveOn: string,
    expectedType?: string,
  ) {
    const record = objectById(id);
    if (
      record?.object_type !== "STOCK_CLASS" ||
      (typeof record.board_approval_date === "string" &&
        record.board_approval_date > effectiveOn) ||
      (expectedType !== undefined && record.class_type !== expectedType)
    ) {
      throw new EquityIssuanceError("invalid_references");
    }
  }

  for (const issuance of draft.issuances) {
    if ("stock_class_id" in issuance) {
      const classType =
        issuance.kind === "common" || issuance.kind === "preferred"
          ? issuance.kind.toUpperCase()
          : undefined;
      requireClass(issuance.stock_class_id, issuance.date, classType);
    } else {
      for (const { conversion_right: right } of issuance.conversion_triggers) {
        if (right.converts_to_stock_class_id !== undefined)
          requireClass(right.converts_to_stock_class_id, issuance.date);
      }
    }
  }
  return new TextEncoder().encode(JSON.stringify(proposed));
}
