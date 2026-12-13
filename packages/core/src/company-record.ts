import { z } from "zod";

export const civilDateSchema = z.iso
  .date()
  .refine(
    (date) => !date.startsWith("0000-"),
    "Civil dates must be in years 0001 through 9999",
  );

export const jurisdictionSchema = z
  .string()
  .regex(/^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/u, "Expected a jurisdiction code");

const idSchema = z.guid();
export const utcTimestampSchema = z.iso
  .datetime({ offset: true })
  .refine((timestamp) => {
    const isUtc = timestamp.endsWith("Z") || timestamp.endsWith("+00:00");
    return (
      isUtc && !timestamp.startsWith("0000-") && !/\.\d{7}/u.test(timestamp)
    );
  }, "Expected a UTC timestamp with up to six fractional digits");
const auditFields = {
  created_at: utcTimestampSchema,
  updated_at: utcTimestampSchema,
  created_by: idSchema.nullable(),
};
const directoryIdentityFields = {
  id: idSchema,
  company_id: idSchema,
  ...auditFields,
};

function normalizeName(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/gu, " ");
}

const storedNameSchema = z
  .string()
  .min(1)
  .refine(
    (name) => Array.from(name).length <= 200,
    "Use at most 200 characters",
  )
  .refine((name) => name === normalizeName(name), "Expected a normalized name")
  .refine(
    (name) => !/[\p{Cc}\p{Cs}]/u.test(name),
    "Name contains invalid characters",
  );
const editableNameSchema = z
  .string()
  .superRefine((name, context) => {
    const maximum = 1024;
    // JavaScript string length counts UTF-16 code units, matching SQL.
    if (name.length > maximum) {
      context.addIssue({
        code: "too_big",
        origin: "string",
        maximum,
        inclusive: true,
      });
    }
  })
  .transform(normalizeName)
  .pipe(storedNameSchema);

export const registeredAgentReferenceSchema = z.strictObject({
  kind: z.enum(["person", "organization"]),
  id: idSchema,
});

export const documentVersionReferenceSchema = z.strictObject({
  document_id: idSchema,
  document_version_id: idSchema,
});

export const companyProfileInputSchema = z.strictObject({
  jurisdiction: jurisdictionSchema,
  formation_date: civilDateSchema,
  registered_agent: registeredAgentReferenceSchema.nullable(),
  charter_document_version_id: idSchema.nullable(),
  bylaws_document_version_id: idSchema.nullable(),
});

export const companyProfileSchema = companyProfileInputSchema.extend({
  company_id: idSchema,
  ...auditFields,
});

export const personStateSchema = z.strictObject({ name: storedNameSchema });
export const personInputSchema = z.strictObject({ name: editableNameSchema });
export const personSchema = personStateSchema.extend(directoryIdentityFields);

export const organizationStateSchema = z.strictObject({
  name: storedNameSchema,
});
export const organizationInputSchema = z.strictObject({
  name: editableNameSchema,
});
export const organizationSchema = organizationStateSchema.extend(
  directoryIdentityFields,
);

const roleFields = {
  person_id: idSchema,
  kind: z.enum(["director", "officer"]),
  starts_on: civilDateSchema,
  ends_on: civilDateSchema.nullable(),
};
const termOrderError = {
  path: ["ends_on"],
  error: "End date must be on or after start date",
};

function hasOrderedDates(term: { starts_on: string; ends_on: string | null }) {
  return term.ends_on === null || term.starts_on <= term.ends_on;
}

export const roleHeldInputSchema = z
  .strictObject({ ...roleFields, title: editableNameSchema })
  .refine(hasOrderedDates, termOrderError);

export const roleHeldStateSchema = z
  .strictObject({ ...roleFields, title: storedNameSchema })
  .refine(hasOrderedDates, termOrderError);

export const roleHeldSchema = roleHeldStateSchema.safeExtend(
  directoryIdentityFields,
);

export const stockClassReferenceSchema = z.strictObject({
  stock_class_id: z
    .string()
    .refine((id) => id.trim().length > 0, "Expected an OCF object ID"),
});

export type CompanyProfileInput = z.input<typeof companyProfileInputSchema>;
export type CompanyProfile = z.infer<typeof companyProfileSchema>;
export type PersonInput = z.input<typeof personInputSchema>;
export type Person = z.infer<typeof personSchema>;
export type OrganizationInput = z.input<typeof organizationInputSchema>;
export type Organization = z.infer<typeof organizationSchema>;
export type RoleHeldInput = z.input<typeof roleHeldInputSchema>;
export type RoleHeld = z.infer<typeof roleHeldSchema>;
export type StockClassReference = z.infer<typeof stockClassReferenceSchema>;
