import { z } from "zod";

export const vaultVersionNumberSchema = z.int().min(1).max(2_147_483_647);
export const vaultIdSchema = z.guid().toLowerCase();
export const vaultFolderSchema = z.enum([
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
export const vaultTimestampSchema = z.iso
  .datetime({ offset: true })
  .transform((value, ctx) => {
    // Keep all six PostgreSQL fractional digits for comparisons and cursor filters.
    const match =
      /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00:00)$/u.exec(
        value,
      );
    // PostgreSQL has no year zero.
    if (!match || value.startsWith("0000-")) {
      ctx.issues.push({
        code: "custom",
        input: value,
        message: "Expected a UTC timestamp",
      });
      return z.NEVER;
    }
    return `${match[1]}.${(match[2] ?? "").padEnd(6, "0")}Z`;
  });
export const vaultCatalogCursorSchema = z.strictObject({
  createdAt: vaultTimestampSchema,
  id: vaultIdSchema,
});
