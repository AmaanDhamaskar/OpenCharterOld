import { z } from "zod";
import {
  EquityLedgerReadError,
  storedId,
  unavailable,
} from "./equity-ledger-response.ts";

const pageSize = 250;
const pageByteLimit = 128 * 1024;

const versionLink = z.strictObject({
  document_id: storedId,
  document_version_id: storedId,
});
const itemSchema = z.strictObject({
  transaction_row_id: storedId,
  instrument: versionLink.nullable(),
  consent: versionLink.nullable(),
});
const pageSchema = z.strictObject({
  company_id: storedId,
  actor_id: storedId,
  membership_id: storedId,
  membership_updated_at: z.string(),
  items: z.array(itemSchema).max(pageSize),
});

export type DecodeEquityEvidenceJson = (
  bytes: Uint8Array,
) => { ok: true; value: unknown } | { ok: false };

type PostedEquityEvidence = z.infer<typeof itemSchema> & {
  transaction_id: string;
};

async function readPage(
  response: Response,
  signal: AbortSignal,
  decode: DecodeEquityEvidenceJson,
) {
  if (response.redirected || response.status !== 200) {
    void response.body?.cancel().catch(() => {});
    if (response.redirected) throw unavailable();
    if (response.status === 401)
      throw new EquityLedgerReadError("unauthenticated");
    if (response.status === 403) throw new EquityLedgerReadError("forbidden");
    throw unavailable();
  }

  try {
    signal.throwIfAborted();
    const mime = response.headers.get("content-type")?.split(";")[0].trim();
    const length = response.headers.get("content-length");
    const encoding = response.headers.get("content-encoding") ?? "identity";
    if (
      !response.body ||
      mime?.toLowerCase() !== "application/json" ||
      encoding.toLowerCase() !== "identity" ||
      (length !== null &&
        (!/^\d+$/u.test(length) || Number(length) > pageByteLimit))
    ) {
      throw unavailable();
    }

    const body = new Uint8Array(pageByteLimit);
    const reader = response.body.getReader();
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        if (size + value.byteLength > pageByteLimit) throw unavailable();
        body.set(value, size);
        size += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
    if (length !== null && Number(length) !== size) throw unavailable();

    const decoded = decode(body.subarray(0, size));
    if (!decoded.ok) throw unavailable();
    return pageSchema.parse(decoded.value);
  } catch {
    void response.body?.cancel().catch(() => {});
    throw unavailable();
  }
}

export async function readPostedEquityEvidence(
  objects: readonly { id: string; ocf_id: string; object_type: string }[],
  grant: {
    company_id: string;
    user_id: string;
    id: string;
    updated_at: string;
  },
  decode: DecodeEquityEvidenceJson,
  transport: {
    origin: string;
    request: RequestInit & {
      headers: Record<string, string>;
      signal: AbortSignal;
    };
    requestFetch: typeof fetch;
    requireLiveSession: () => void;
  },
) {
  // Match the T24 SQL predicate for the pinned OCF Transactions file.
  const transactions = objects.filter(
    ({ object_type }) =>
      object_type.startsWith("TX_") ||
      object_type === "CE_STAKEHOLDER_RELATIONSHIP" ||
      object_type === "CE_STAKEHOLDER_STATUS",
  );
  const { origin, request, requestFetch, requireLiveSession } = transport;
  const evidence: PostedEquityEvidence[] = [];
  const versionDocuments = new Map<string, string>();
  for (let offset = 0; offset < transactions.length; offset += pageSize) {
    // The ledger reader has already checked that row UUIDs are unique.
    const batch = transactions.slice(offset, offset + pageSize);
    requireLiveSession();
    const response = await requestFetch(
      new URL("/rest/v1/rpc/read_posted_equity_evidence", origin),
      {
        ...request,
        method: "POST",
        headers: {
          ...request.headers,
          "Accept-Encoding": "identity",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_company_id: grant.company_id,
          p_membership_id: grant.id,
          p_membership_updated_at: grant.updated_at,
          p_transaction_row_ids: batch.map(({ id }) => id),
        }),
      },
    );

    const page = await readPage(response, request.signal, decode);
    requireLiveSession();
    if (
      page.company_id !== grant.company_id ||
      page.actor_id !== grant.user_id ||
      page.membership_id !== grant.id ||
      page.membership_updated_at !== grant.updated_at ||
      page.items.length !== batch.length
    ) {
      throw unavailable();
    }
    for (const [index, item] of page.items.entries()) {
      const transaction = batch[index];
      if (item.transaction_row_id !== transaction.id) throw unavailable();
      for (const link of [item.instrument, item.consent]) {
        if (link === null) continue;
        const { document_id, document_version_id } = link;
        const previous = versionDocuments.get(document_version_id);
        if (previous !== undefined && previous !== document_id)
          throw unavailable();
        versionDocuments.set(document_version_id, document_id);
      }
      evidence.push({ ...item, transaction_id: transaction.ocf_id });
    }
  }
  return evidence;
}
