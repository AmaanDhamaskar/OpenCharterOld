import "server-only";

import { z } from "zod";
import { reviewSelection, reviewTimestamp } from "./review-input";

const uuid = reviewSelection.shape.company_id.length(36);
const date = z.iso.date().refine((value) => !value.startsWith("0000-"));
const ocfId = z.string().min(1);

// The cap table emits exact nonnegative integers and ratios with components
// of up to 512 digits. Keep the original strings throughout this read.
const whole = z.string().regex(/^(?:0|[1-9][0-9]{0,511})(?![\s\S])/u);
const ratio = /^[1-9]\d{0,511}\/(?:[2-9]|[1-9]\d{1,511})(?![\s\S])/u;
const quantity = whole.or(z.string().regex(ratio));
const vestingAmounts = {
  vestedQuantity: quantity,
  unvestedQuantity: quantity,
};
const position = {
  securityId: ocfId,
  stockClassId: ocfId.nullable(),
  shares: whole,
};

export const holderProjectionInput = z.strictObject({
  company_id: uuid,
  actor_id: uuid,
  membership_id: uuid,
  membership_updated_at: reviewTimestamp,
  as_of: date,
});

export const holderProjectionResponse = z.strictObject({
  mappingId: uuid,
  stakeholderId: uuid,
  stakeholderOcfId: ocfId,
  asOf: date,
  stock: z.array(
    z.strictObject({
      ...position,
      stockClassId: ocfId,
      vesting: z
        .discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("unresolved") }),
          z.strictObject({ kind: z.literal("resolved"), ...vestingAmounts }),
        ])
        .nullable(),
    }),
  ),
  awards: z.array(
    z.strictObject({
      ...position,
      kind: z.enum(["option", "rsu"]),
      ...vestingAmounts,
      stoppedQuantity: quantity,
      exercisableQuantity: whole,
      releasableQuantity: whole,
      expiresOn: date.nullable(),
    }),
  ),
  pendingDeliveries: z.array(z.strictObject({ ...position, settlesOn: date })),
  warrants: z.array(z.strictObject({ ...position, shares: whole.nullable() })),
  convertibles: z.array(
    z.strictObject({
      securityId: ocfId,
      principal: z.strictObject({
        amount: quantity,
        currency: z.string().length(3).regex(/^[A-Z]{3}$/u),
      }),
    }),
  ),
});
