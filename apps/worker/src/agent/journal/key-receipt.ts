import {
  generateCompanyKey,
  type CompanyKeyWrapper,
} from "@opencharter/signing";
import { z } from "zod";
import { claimsSchema } from "./schema.ts";

const id = claimsSchema.shape.sub;
const receipt = z.tuple([
  z.strictObject({
    company_id: id,
    run_id: id,
    wrapped_key: z.record(z.string(), z.unknown()),
  }),
]);

export function readJournalKeyReceipt(
  rows: unknown[],
  companyId: string,
  runId: string,
) {
  const [row] = receipt.parse(rows);
  if (row.company_id !== companyId || row.run_id !== runId) throw new Error();
  return row.wrapped_key;
}

export function wrapJournalKeyCandidate(
  companyKeys: CompanyKeyWrapper,
  companyId: string,
) {
  const candidate = generateCompanyKey();
  try {
    return companyKeys.wrapCompanyKey(companyId, candidate);
  } finally {
    candidate.fill(0);
  }
}
