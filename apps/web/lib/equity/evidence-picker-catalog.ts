import "server-only";

import {
  EquityLedgerReadError,
  type OpenEquityLedgerSession,
} from "@opencharter/core/server/equity-ledger";
import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { z } from "zod";
import {
  vaultTimestampSchema,
  vaultVersionNumberSchema,
} from "../vault/browse-inputs";
import type { EquityEvidenceChoice } from "./evidence-picker-contract";

const pageSize = 20;
const byteLimit = 64 * 1024;
export const evidencePageSchema = z
  .int()
  .min(0)
  .max(Math.floor(2_147_483_647 / pageSize) - 1);
export const evidenceIdSchema = z
  .guid()
  .refine((id) => id === id.toLowerCase());

const versionRow = z.strictObject({
  id: evidenceIdSchema,
  company_id: evidenceIdSchema,
  document_id: evidenceIdSchema,
  version_number: vaultVersionNumberSchema,
  created_at: vaultTimestampSchema,
  document: z.strictObject({
    id: evidenceIdSchema,
    company_id: evidenceIdSchema,
    title: z.string().min(1).max(510),
    workspace_scope: z.literal("equity"),
    privileged: z.literal(false),
  }),
});
const versionRows = z.array(versionRow).max(pageSize + 1);
const unavailable = () => new EquityLedgerReadError("unavailable");

type Session = Awaited<ReturnType<OpenEquityLedgerSession>>;
type Activity = { signal: AbortSignal; checkActive: () => void };

async function readRows(response: Response, activity: Activity) {
  activity.checkActive();
  if (response.status === 401)
    throw new EquityLedgerReadError("unauthenticated");
  if (response.status === 403) throw new EquityLedgerReadError("forbidden");
  const mime = response.headers.get("content-type")?.split(";")[0].trim();
  if (response.status !== 200 || !response.body || mime !== "application/json")
    throw unavailable();

  const bytes = new Uint8Array(byteLimit);
  const reader = response.body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  activity.signal.addEventListener("abort", cancel, { once: true });
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      activity.checkActive();
      if (done) break;
      if (size + value.byteLength > byteLimit) throw unavailable();
      bytes.set(value, size);
      size += value.byteLength;
    }
    const decoded = decodeProposalJsonBytes(bytes.subarray(0, size));
    if (!decoded.ok) throw unavailable();
    const parsed = versionRows.safeParse(decoded.value);
    if (!parsed.success) throw unavailable();
    return parsed.data;
  } finally {
    activity.signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

async function readVersionWindow(
  endpoint: URL,
  offset: number,
  limit: number,
  session: Session,
  activity: Activity,
) {
  const url = new URL(endpoint);
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("limit", String(limit));

  activity.checkActive();
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: activity.signal,
    headers: {
      Accept: "application/json",
      "Cache-Control": "no-store",
      Prefer: "handling=strict, timezone=UTC",
      apikey: session.key,
      Authorization: session.bearer,
    },
  });

  try {
    const rows = await readRows(response, activity);
    if (rows.length > limit) throw unavailable();
    return rows;
  } finally {
    void response.body?.cancel().catch(() => {});
  }
}

export async function readEvidencePage(
  companyId: string,
  page: number,
  session: Session,
  activity: Activity,
) {
  const endpoint = new URL("/rest/v1/document_versions", session.url);
  // Use a numeric window. Document and version references never enter the URL.
  endpoint.search = new URLSearchParams({
    select:
      "id,company_id,document_id,version_number,created_at,document:documents!document_versions_company_id_document_id_fkey!inner(id,company_id,title,workspace_scope,privileged)",
    company_id: `eq.${companyId}`,
    "document.company_id": `eq.${companyId}`,
    "document.workspace_scope": "eq.equity",
    "document.privileged": "eq.false",
    order: "created_at.asc,id.asc",
  }).toString();

  const rows: z.infer<typeof versionRows> = [];
  // A deployment row cap can shorten any window. Advance by the number
  // returned and keep reading until the lookahead or an empty window.
  while (rows.length <= pageSize) {
    const window = await readVersionWindow(
      endpoint,
      page * pageSize + rows.length,
      pageSize + 1 - rows.length,
      session,
      activity,
    );
    if (window.length === 0) break;
    rows.push(...window);
  }

  const seen = new Set<string>();
  const items: EquityEvidenceChoice[] = [];
  for (const [index, row] of rows.entries()) {
    const previous = rows[index - 1];
    if (
      row.company_id !== companyId ||
      row.document.company_id !== companyId ||
      row.document.id !== row.document_id ||
      seen.has(row.id) ||
      (previous &&
        (previous.created_at > row.created_at ||
          (previous.created_at === row.created_at && previous.id >= row.id)))
    ) {
      throw unavailable();
    }
    seen.add(row.id);
    items.push({
      documentId: row.document_id,
      versionId: row.id,
      versionNumber: row.version_number,
      title: row.document.title,
      page,
    });
  }
  return {
    items: items.slice(0, pageSize),
    nextPage: items.length > pageSize ? page + 1 : null,
  };
}
