import { z } from "zod";
import { decodeUniqueJson } from "../../journal/rpc-json.ts";
import {
  claimsSchema,
  manifestSchema,
  maxSequence,
} from "../../journal/schema.ts";
import { closureHistoryReceiptSchema } from "../actions/receipts.ts";

const id = claimsSchema.shape.sub;
const resourceState = /^[0-9a-f]{64}$/u;

const releaseReply = z.strictObject({
  company_id: id,
  run_id: id,
  request_id: id,
  last_sequence: z.int().min(0).max(maxSequence),
  run_status: manifestSchema.shape.run_status,
  audit_id: id,
  resource_state: z.string().length(64).regex(resourceState),
  closure_receipt: closureHistoryReceiptSchema.nullable(),
});

export const maxReleaseReplyBytes = 64 * 1024;

type ObligationStatus = "open" | "completed";
type ObligationSelection =
  | { kind: "list"; status: ObligationStatus | null }
  | {
      kind: "exact";
      obligation_id: string;
      revision: number;
      status: ObligationStatus;
    };

export type HistoryReleaseResources =
  | { kind: "prefix" }
  | {
      kind: "assistant";
      vault: { document_id: string; version_id: string }[];
      equity_revision: string | null;
      obligations: ObligationSelection | null;
    }
  | {
      kind: "closure";
      action_id: string;
      obligation_id: string;
      obligation_revision: number;
      evidence_document_id: string;
      evidence_document_version_id: string;
    };

export type HistoryReleaseSelection = Readonly<{
  audit: Readonly<{ audit_id: string; last_sequence: number }>;
  runStatus: z.output<typeof manifestSchema>["run_status"];
  resources: HistoryReleaseResources;
  expectedState?: string;
}>;

export function parseReleaseReply(body: string) {
  return releaseReply.parse(
    decodeUniqueJson(body, true, {
      depth: 4,
      tokens: 2080,
      integer: /^(?:0|[1-9][0-9]{0,9})$/u,
    }),
  );
}
