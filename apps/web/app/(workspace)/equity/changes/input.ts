import "server-only";

import { decodeOcfJsonBytes } from "@opencharter/equity/server";
import { z } from "zod";
import { date } from "../../../../lib/equity/issuance-builders/terms";
import { lifecycleDraft } from "../../../../lib/equity/lifecycle-builders/input";
import { parseSuccessorFields } from "../../../../lib/equity/successor-fields";
import { stockChoiceKey } from "../../../../lib/equity/successor-fields/contract";
import {
  changeLabels,
  eventFields,
  maxSuccessorEvidence,
  type ChangeChoices,
  type ChangeKind,
} from "./contract";

const maxBytes = 256 * 1024;
const evidenceRef = z.strictObject({
  documentId: z.guid(),
  versionId: z.guid(),
  page: z.int().nonnegative(),
});
const evidencePair = z.strictObject({
  instrument: evidenceRef.nullable(),
  consent: evidenceRef.nullable(),
});
const advancedFields = z.strictObject({
  results: z.array(z.unknown()).min(1).max(16).optional(),
  balance: z.unknown().optional(),
  capitalization_definition: z.unknown().optional(),
});

export class ChangeInputError extends Error {
  constructor(message = "Check the required event fields and exact terms.") {
    super(message);
    this.name = "ChangeInputError";
  }
}

function invalid(): never {
  throw new ChangeInputError();
}

function collect(form: FormData) {
  const fields = new Map<string, string>();
  const stock = new FormData();
  let bytes = 0;
  let count = 0;
  for (const [name, value] of form) {
    if (
      typeof value !== "string" ||
      ++count > 450 ||
      (bytes += Buffer.byteLength(name) + Buffer.byteLength(value)) > maxBytes
    )
      invalid();
    if (name.startsWith("stock.")) {
      stock.append(name, value);
    } else {
      if (fields.has(name)) invalid();
      fields.set(name, value);
    }
  }
  function take(name: string) {
    const value = fields.get(name);
    fields.delete(name);
    return value || undefined;
  }
  return {
    stock,
    take,
    require(name: string) {
      return take(name) ?? invalid();
    },
    done() {
      if (fields.size) invalid();
    },
  };
}

function json(value: string) {
  const parsed = decodeOcfJsonBytes(new TextEncoder().encode(value));
  return parsed.ok ? parsed.value : invalid();
}

export function readChangeInput(
  form: FormData,
  choices: ChangeChoices,
  target: { companyId: string; revision: string },
  id: string,
) {
  const fields = collect(form);
  const kind = fields.require("kind") as ChangeKind;
  if (!Object.hasOwn(changeLabels, kind)) invalid();
  const selected = fields.require("source");
  const source = choices.sources.find(
    ({ objectId }) => stockChoiceKey(objectId) === selected,
  );
  const objectType = source?.operations[kind];
  if (!source || !objectType)
    throw new ChangeInputError("Choose a source that supports this change.");

  const eventDate = fields.require("date");
  if (!date.safeParse(eventDate).success || eventDate < source.date)
    throw new ChangeInputError(
      "Enter an effective date on or after the source.",
    );

  const flags = eventFields(kind, source);
  const event: Record<string, unknown> = {
    id,
    date: eventDate,
    object_type: objectType,
    [kind === "reserve" ? "stock_plan_id" : "security_id"]: source.id,
  };
  if (flags.quantity)
    event[kind === "conversion" ? "quantity_converted" : "quantity"] =
      fields.require("quantity");
  if (flags.principal || kind === "repurchase")
    event[flags.principal ? "amount" : "price"] = {
      amount: fields.require("amount"),
      currency: fields.require("currency"),
    };
  if (flags.reason)
    event.reason_text = fields.require("reason").replace(/\r\n/gu, "\n");
  if (flags.consideration) {
    const consideration = fields.take("consideration");
    if (consideration)
      event.consideration_text = consideration.replace(/\r\n/gu, "\n");
  }
  if (flags.trigger || kind === "start") {
    const key = fields.require("reference");
    const references = flags.trigger ? source.triggers : source.conditions;
    const reference = references.find(({ id }) => stockChoiceKey(id) === key);
    if (!reference) invalid();
    event[flags.trigger ? "trigger_id" : "vesting_condition_id"] = reference.id;
  }
  if (kind === "reserve") {
    event.shares_reserved = fields.require("shares_reserved");
    event.board_approval_date = fields.take("board_approval_date");
    event.stockholder_approval_date = fields.take("stockholder_approval_date");
  }

  const mode = fields.take("mode");
  if (mode === "advanced") {
    if ((!flags.results && !flags.balance) || [...fields.stock].length !== 0)
      invalid();
    const details = advancedFields.safeParse(json(fields.require("advanced")));
    if (
      !details.success ||
      Boolean(details.data.results) !== flags.results ||
      (details.data.balance !== undefined && !flags.balance) ||
      (details.data.capitalization_definition !== undefined &&
        !flags.capitalization)
    )
      invalid();
    Object.assign(event, details.data);
  } else {
    if (mode || flags.requiresAdvanced) invalid();
    const stock = parseSuccessorFields(fields.stock, {
      eventDate,
      includeResult: flags.results,
      allowBalance: flags.stockBalance,
      choices: choices.stock,
    });
    if (!stock.ok)
      throw new ChangeInputError("Check the stock result and balance fields.");
    if (stock.result) event.results = [stock.result];
    if (stock.balance) event.balance = stock.balance;
  }

  const evidence = evidencePair.safeParse(json(fields.require("evidence")));
  if (!evidence.success) invalid();
  const includeSuccessors = fields.take("successor_evidence");
  if (includeSuccessors !== undefined && includeSuccessors !== "on") invalid();

  const draft = lifecycleDraft.safeParse({
    ...target,
    events: [event],
    evidence: [],
  });
  if (!draft.success) invalid();
  const parsed = draft.data.events[0]!;
  const successors = [
    ...("results" in parsed ? parsed.results : []),
    ...("balance" in parsed && parsed.balance ? [parsed.balance] : []),
  ];
  if (successors.some(({ date }) => date !== eventDate))
    throw new ChangeInputError(
      "Use the event date on every resulting issuance.",
    );
  const ids = [
    parsed.id,
    ...successors.flatMap((item) => [item.id, item.security_id]),
  ];
  if (new Set(ids).size !== ids.length)
    throw new ChangeInputError("Enter distinct new object and security IDs.");

  const overrides = new Map<string, typeof evidence.data>();
  const successorIds = new Map(
    successors.map(({ id }) => [stockChoiceKey(id), id]),
  );
  for (let index = 0; index < maxSuccessorEvidence; index++) {
    const key = fields.take("issuance." + index);
    const pair = fields.take("evidence." + index);
    if (key === undefined && pair === undefined) break;
    const issuanceId = key === undefined ? undefined : successorIds.get(key);
    if (!issuanceId || !pair || overrides.has(issuanceId)) invalid();
    const parsedPair = evidencePair.safeParse(json(pair));
    if (!parsedPair.success) invalid();
    overrides.set(issuanceId, parsedPair.data);
  }
  fields.done();

  const transactionIds = [parsed.id, ...successorIds.values()];
  const fallback = includeSuccessors
    ? evidence.data
    : { instrument: null, consent: null };
  return {
    draft: draft.data,
    source,
    evidenceChoices: [
      evidence.data,
      ...successors.map(({ id }) => overrides.get(id) ?? fallback),
    ],
    transactionIds,
  };
}
