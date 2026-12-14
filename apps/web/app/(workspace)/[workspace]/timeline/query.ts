import { z } from "zod";
import { utcTimestamp } from "../../../../lib/compliance/schemas";

const querySchema = z.strictObject({
  cutoff: z.string().max(32).optional(),
  privileged: z.literal("1").optional(),
});

export function historyQuery(input: unknown, now: string) {
  const query = querySchema.safeParse(input);
  if (!query.success) return null;

  const cutoffInput = query.data.cutoff ?? now;
  const instant = z.iso.date().safeParse(cutoffInput).success
    ? `${cutoffInput}T23:59:59.999999Z`
    : cutoffInput;
  const cutoff = utcTimestamp.safeParse(instant);
  if (!cutoff.success) return null;
  return {
    cutoffInput,
    cutoff: cutoff.data,
    includePrivileged: query.data.privileged === "1",
  };
}
