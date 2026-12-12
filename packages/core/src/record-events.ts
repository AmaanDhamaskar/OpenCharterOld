import { z } from "zod";
import {
  companyProfileInputSchema,
  documentVersionReferenceSchema,
  organizationStateSchema,
  personStateSchema,
  roleHeldStateSchema,
} from "./company-record.ts";

const eventReferenceFields = {
  record_id: z.guid(),
  source: documentVersionReferenceSchema.nullable(),
};

export const recordEventPayloadSchema = z
  .discriminatedUnion("record_type", [
    z.strictObject({
      ...eventReferenceFields,
      record_type: z.literal("company_profile"),
      before: companyProfileInputSchema.nullable(),
      after: companyProfileInputSchema.nullable(),
    }),
    z.strictObject({
      ...eventReferenceFields,
      record_type: z.literal("person"),
      before: personStateSchema.nullable(),
      after: personStateSchema.nullable(),
    }),
    z.strictObject({
      ...eventReferenceFields,
      record_type: z.literal("organization"),
      before: organizationStateSchema.nullable(),
      after: organizationStateSchema.nullable(),
    }),
    z.strictObject({
      ...eventReferenceFields,
      record_type: z.literal("role_held"),
      before: roleHeldStateSchema.nullable(),
      after: roleHeldStateSchema.nullable(),
    }),
  ])
  .refine(
    ({ before, after }) => before !== null || after !== null,
    "A record event must have a before or after state",
  );

export type RecordEventPayload = z.infer<typeof recordEventPayloadSchema>;
