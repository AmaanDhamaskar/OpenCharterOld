import "server-only";

import {
  equityWireLimits,
  getEquityPermissions,
  type EquityCommand,
} from "@opencharter/core";
import {
  EquityLedgerReadError,
  readBoundEquityLedgerSnapshot,
  type OpenEquityLedgerSession,
} from "@opencharter/core/server/equity-ledger";
import { z } from "zod";
import {
  evidenceIdSchema,
  evidencePageSchema,
  readEvidencePage,
} from "./evidence-picker-catalog";
import { openEquityLedgerSession } from "./ledger-read";

const pageInput = z.strictObject({
  selection: z.unknown(),
  page: evidencePageSchema.default(0),
});
const reference = z.strictObject({
  documentId: evidenceIdSchema,
  versionId: evidenceIdSchema,
  page: evidencePageSchema,
});
const choices = z.strictObject({
  instrument: reference.nullable(),
  consent: reference.nullable(),
});
function boundedArray<T extends z.ZodType>(item: T) {
  const limit = equityWireLimits.proposalObjects;
  return z
    .custom<unknown[]>((value) => Array.isArray(value) && value.length <= limit)
    .pipe(z.array(item).min(1));
}
const verifyInput = z.strictObject({
  selection: z.unknown(),
  choices: boundedArray(choices),
});
const transactionIdsInput = boundedArray(
  z
    .string()
    .min(1)
    .max(equityWireLimits.transactionIdLength, { abort: true })
    .refine((id) => !id.includes("\0") && !/[\uD800-\uDFFF]/u.test(id)),
).refine((ids) => new Set(ids).size === ids.length);
const kinds = ["instrument", "consent"] as const;
type Page = Awaited<ReturnType<typeof readEvidencePage>>;
type NativeCommand = Extract<EquityCommand, { command: "propose_native" }>;
type Evidence = NativeCommand["evidence"];

function parse<T extends z.ZodType>(schema: T, input: unknown) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new EquityLedgerReadError("invalid_request");
  return parsed.data;
}

function withEvidenceCatalog<T>(
  selection: unknown,
  use: (readPage: (page: number) => Promise<Page>) => Promise<T>,
  signal?: AbortSignal,
) {
  let session: Awaited<ReturnType<OpenEquityLedgerSession>>;
  return readBoundEquityLedgerSnapshot(
    { mode: "continuation", selection },
    async (...args) => {
      session = await openEquityLedgerSession(...args);
      return session;
    },
    async ({ selection: verified }, activity) => {
      const permissions = getEquityPermissions({
        role: verified.role,
        workspace_scopes: verified.workspaceScopes,
      });
      if (!permissions.canProposeLedgerChange)
        throw new EquityLedgerReadError("forbidden");

      const result = await use((page) =>
        readEvidencePage(verified.companyId, page, session, activity),
      );
      await activity.recheckAuthority();
      return result;
    },
    signal,
  );
}

/** List the caller's eligible version metadata using the current T80 selection. */
export async function listEquityEvidenceChoices(
  input: unknown,
  signal?: AbortSignal,
) {
  const { selection, page } = parse(pageInput, input);
  return withEvidenceCatalog(selection, (readPage) => readPage(page), signal);
}

/** Bind one pair of independently optional choices to each trusted transaction ID. */
export async function verifyEquityEvidenceChoices(
  input: unknown,
  serverTransactionIds: readonly string[],
  signal?: AbortSignal,
): Promise<Evidence> {
  const { selection, choices } = parse(verifyInput, input);
  const ids = parse(transactionIdsInput, serverTransactionIds);
  if (ids.length !== choices.length)
    throw new EquityLedgerReadError("invalid_request");

  return withEvidenceCatalog(
    selection,
    async (readPage) => {
      const evidence: Evidence = [];
      const pages = new Map<number, Page>();
      for (const [index, pair] of choices.entries()) {
        for (const kind of kinds) {
          const ref = pair[kind];
          if (ref === null) continue;
          let page = pages.get(ref.page);
          if (!page) {
            page = await readPage(ref.page);
            pages.set(ref.page, page);
          }
          if (
            !page.items.some(
              (item) =>
                item.documentId === ref.documentId &&
                item.versionId === ref.versionId,
            )
          ) {
            throw new EquityLedgerReadError("changed");
          }

          evidence.push({
            transaction_id: ids[index],
            kind,
            document_id: ref.documentId,
            document_version_id: ref.versionId,
          });
        }
      }
      return evidence;
    },
    signal,
  );
}
