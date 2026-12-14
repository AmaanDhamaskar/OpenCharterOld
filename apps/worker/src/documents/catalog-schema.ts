import { z } from "zod";

const tagList = z.custom<string[]>(
  (value) => Array.isArray(value) && value.length <= 20,
);
const normalizedTag = z
  .string()
  .max(48)
  .regex(/^[a-z0-9][a-z0-9 _-]*$/u)
  .refine((tag) => !tag.endsWith(" ") && !tag.includes("  "));

export const catalogId = z.guid().toLowerCase();
export const catalogReceiptId = z
  .guid()
  .refine((id) => id === id.toLowerCase());
export const catalogRevision = z.number().int().min(1).max(2_147_483_647);
export const catalogWorkspaceScope = z.enum([
  "record",
  "equity",
  "legal",
  "compliance",
  "governance",
  "fundraising",
]);
// PostgreSQL checks for a non-whitespace character using the database collation.
export const catalogTitle = z
  .string()
  .min(1)
  .refine(
    (title) =>
      title.length <= 510 &&
      [...title].length <= 255 &&
      !title.includes("\0") &&
      !/[\uD800-\uDFFF]/u.test(title),
  );
export const catalogFolder = z.enum([
  "formation",
  "equity",
  "financings",
  "governance",
  "contracts",
  "ip",
  "compliance",
  "tax",
  "audit",
  "fundraising",
]);

// Bound the array before parsing its elements. Strict ordering also rejects duplicates.
export const catalogTags = tagList
  .pipe(z.array(normalizedTag))
  .refine((tags) =>
    tags.every((tag, index) => index === 0 || tags[index - 1] < tag),
  );
export const submittedCatalogTags = tagList
  .pipe(
    z.array(
      z
        .string()
        .max(128)
        .regex(/^[A-Za-z0-9 _-]+$/u),
    ),
  )
  .transform((tags) =>
    tags.map((tag) => tag.trim().replace(/ +/gu, " ").toLowerCase()).sort(),
  )
  .pipe(catalogTags);
