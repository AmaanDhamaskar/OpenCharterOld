import "server-only";

import {
  decodeProposalJsonBytes,
  OCF_PACKAGE_LIMITS,
} from "@opencharter/equity/server";
import { validateOcfFile } from "@opencharter/equity/validation";
import { z } from "zod";
import {
  EquityLedgerReadError,
  withBoundEquityLedger,
  type readBoundEquityLedger,
} from "./ledger-read";

const format = z.enum(["ocf", "csv"]);
const inputSchema = z.strictObject({ selection: z.unknown(), format });
const uuid = z.guid().refine((value) => value === value.toLowerCase());
const utcTimestamp = z.iso
  .datetime({ offset: true })
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .refine((value) => !value.startsWith("0000-"));
const revision = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,18})$/u)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
const receiptSchema = z.strictObject({
  company_id: uuid,
  actor_id: uuid,
  membership_id: uuid,
  membership_updated_at: utcTimestamp,
  ledger_revision: revision,
  format,
  audit_id: uuid,
  authorized_at: utcTimestamp,
  import_manifest: z
    .strictObject({
      ledger_revision: revision,
      metadata: z.strictObject({
        as_of: z.string(),
        generated_at: z.string(),
        comments: z.array(z.string()).optional(),
      }),
    })
    .nullable(),
});

type Receipt = z.infer<typeof receiptSchema>;
type BoundRead = Awaited<ReturnType<typeof readBoundEquityLedger>>;
type PreparationActivity = { signal: AbortSignal; checkActive: () => void };

// The three returned manifest fields are a subset of the capped import context.
// The extra KiB covers the fixed receipt envelope, including Data API spacing.
const receiptBytes = OCF_PACKAGE_LIMITS.contextJsonbBytes + 1024;

function unavailable() {
  return new EquityLedgerReadError("unavailable");
}

async function readReceipt(
  response: Response,
  { signal, checkActive }: PreparationActivity,
): Promise<Receipt> {
  const body = response.body;
  try {
    checkActive();
    if (response.redirected) throw unavailable();
    if (response.status === 401)
      throw new EquityLedgerReadError("unauthenticated");
    if (response.status === 403) throw new EquityLedgerReadError("forbidden");

    const mime = response.headers.get("content-type") ?? "";
    const encoding = response.headers.get("content-encoding") ?? "identity";
    const length = response.headers.get("content-length");
    const applied = response.headers.get("preference-applied");
    if (
      !body ||
      response.status !== 200 ||
      !/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu.test(
        mime,
      ) ||
      encoding.toLowerCase() !== "identity" ||
      applied?.split(",").some((value) => value.trim() === "tx=rollback") ||
      (length !== null &&
        (!/^\d+$/u.test(length) || Number(length) > receiptBytes))
    ) {
      throw unavailable();
    }

    const bytes = new Uint8Array(receiptBytes);
    const reader = body.getReader();
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        checkActive();
        if (done) break;
        if (size + value.byteLength > receiptBytes) throw unavailable();
        bytes.set(value, size);
        size += value.byteLength;
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      reader.releaseLock();
    }
    if (length !== null && Number(length) !== size) throw unavailable();

    const decoded = decodeProposalJsonBytes(bytes.subarray(0, size));
    if (!decoded.ok) throw unavailable();
    const receipt = receiptSchema.safeParse(decoded.value);
    checkActive();
    if (!receipt.success) throw unavailable();
    return receipt.data;
  } finally {
    void body?.cancel().catch(() => {});
  }
}

function matchesManifest(receipt: Receipt, { objects }: BoundRead["snapshot"]) {
  const manifest = receipt.import_manifest;
  if (receipt.format === "csv") return manifest === null;
  if (
    objects.some(
      (row) => row.source === "external" && row.ledger_revision !== "1",
    )
  )
    return false;
  if (objects[0]?.source !== "external") return manifest === null;
  if (!manifest || manifest.ledger_revision !== "1") return false;

  // Use the pinned schema's OCF date/time formats (including leap seconds and
  // offsets). T31 builds the actual file references when it encodes the package.
  const issuer = objects.find((row) => row.object_type === "ISSUER");
  return (
    issuer?.ledger_revision === "1" &&
    Buffer.byteLength(JSON.stringify(manifest.metadata)) <=
      OCF_PACKAGE_LIMITS.contextJsonbBytes &&
    validateOcfFile("OCF_MANIFEST_FILE", {
      ...manifest.metadata,
      file_type: "OCF_MANIFEST_FILE",
      ocf_version: "1.2.1",
      issuer: issuer.payload,
      stock_plans_files: [],
      stock_legend_templates_files: [],
      stock_classes_files: [],
      vesting_terms_files: [],
      valuations_files: [],
      transactions_files: [],
      stakeholders_files: [],
    }).ok
  );
}

/** Prepare one export on the server. Deliver only after the final authority check. */
export async function withAuthorizedEquityExport<T>(
  input: unknown,
  prepare: (
    authorized: BoundRead & { receipt: Receipt },
    activity: PreparationActivity,
  ) => T | Promise<T>,
  signal?: AbortSignal,
) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success || typeof prepare !== "function")
    throw new EquityLedgerReadError("invalid_request");
  const { selection: requested, format } = parsed.data;

  return withBoundEquityLedger(
    { mode: "continuation", selection: requested },
    async ({ snapshot, selection }, { postRpc, signal, checkActive }) => {
      const response = await postRpc("authorize_equity_export", {
        p_format: format,
      });
      const activity = { signal, checkActive };
      const receipt = await readReceipt(response, activity);
      if (
        receipt.company_id !== selection.companyId ||
        receipt.actor_id !== selection.userId ||
        receipt.membership_id !== selection.membershipId ||
        receipt.membership_updated_at !== selection.membershipUpdatedAt ||
        receipt.ledger_revision !== selection.revision ||
        receipt.format !== format ||
        !matchesManifest(receipt, snapshot)
      ) {
        throw unavailable();
      }

      checkActive();
      return prepare({ snapshot, selection, receipt }, activity);
    },
    signal,
  );
}
