import { z } from "zod";
import {
  documentVersionReferenceSchema,
  utcTimestampSchema,
} from "./company-record.ts";
import { workspaceScopeSchema, type WorkspaceScope } from "./roles.ts";

export const vaultHistoryEventKinds = Object.freeze([
  "vault.document.created",
  "vault.document.version_appended",
  "vault.document.metadata_edited",
  "vault.document.extraction_completed",
  "vault.document.term_decided",
] as const);

const historyTimestamp = utcTimestampSchema.refine((value) =>
  /^.{16}:\d{2}/u.test(value),
);
const eventScope = z.object({
  company_id: z.guid(),
  workspace_scope: workspaceScopeSchema,
  privileged: z.boolean(),
});
const versionReceipt = z.strictObject({
  company_id: z.guid(),
  ...documentVersionReferenceSchema.shape,
  version_number: z.int().min(1).max(2_147_483_647),
  media_type: z
    .string()
    .max(127)
    .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/u),
  size_bytes: z.int().min(0).max(8_388_608),
  created_at: historyTimestamp,
  created_by: z.guid(),
});
const legacyState = z.strictObject({
  title: z
    .string()
    .max(510)
    .refine(
      (title) =>
        /[^ \t\n\r\v\f]/u.test(title) &&
        !title.includes("\0") &&
        !/[\uD800-\uDFFF]/u.test(title) &&
        [...title].length <= 255,
    ),
  folder: z.enum([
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
  ]),
  workspace_scope: workspaceScopeSchema,
  privileged: z.boolean(),
  latest_version: versionReceipt,
});
const catalogState = legacyState.extend({
  metadata_revision: z.int().min(1).max(2_147_483_647),
  tags: z
    .array(
      z
        .string()
        .max(48)
        .regex(/^[a-z0-9][a-z0-9 _-]*$/u)
        .refine((tag) => !tag.endsWith(" ") && !tag.includes("  ")),
    )
    .max(20)
    .refine((tags) =>
      tags.every((tag, index) => index === 0 || tags[index - 1]! < tag),
    ),
});
const sourceFields = {
  record_id: z.guid(),
  source: documentVersionReferenceSchema,
};
const documentFields = { ...sourceFields, record_type: z.literal("document") };
const event = z.strictObject({
  ...eventScope.shape,
  id: z.guid(),
  created_at: historyTimestamp,
  created_by: z.guid(),
});
const storedEventSchema = z.discriminatedUnion("kind", [
  event.extend({
    kind: z.literal("vault.document.created"),
    payload: z.strictObject({
      ...documentFields,
      before: z.null(),
      after: z.union([catalogState, legacyState]),
    }),
  }),
  event.extend({
    kind: z.literal("vault.document.version_appended"),
    payload: z.union([
      z.strictObject({
        ...documentFields,
        before: catalogState,
        after: catalogState,
      }),
      z.strictObject({
        ...documentFields,
        before: legacyState,
        after: legacyState,
      }),
    ]),
  }),
  event.extend({
    kind: z.literal("vault.document.metadata_edited"),
    payload: z.strictObject({
      ...documentFields,
      before: catalogState,
      after: catalogState,
    }),
  }),
  event.extend({
    kind: z.literal("vault.document.extraction_completed"),
    payload: z.strictObject({
      ...sourceFields,
      record_type: z.literal("document_extraction"),
      before: z.strictObject({ status: z.literal("running") }),
      after: z
        .strictObject({
          status: z.literal("succeeded"),
          text_status: z.enum(["text", "scanned"]),
          page_count: z.int().min(1).max(256),
          proposal_count: z.int().min(0).max(128),
          has_pdf: z.boolean(),
        })
        .refine(
          ({ text_status, proposal_count }) =>
            text_status === "text" || proposal_count === 0,
        ),
    }),
  }),
  event.extend({
    kind: z.literal("vault.document.term_decided"),
    payload: z.strictObject({
      ...sourceFields,
      record_type: z.literal("document_term_decision"),
      before: z.strictObject({ status: z.literal("pending") }),
      after: z.strictObject({
        action: z.enum(["confirm", "correct", "dismiss"]),
        proposal_index: z.int().min(0).max(127),
      }),
    }),
  }),
]);
const eventSchema = storedEventSchema.transform((event) => {
  if (event.kind === "vault.document.created") {
    const { after } = event.payload;
    return {
      event: {
        ...event,
        payload: { ...event.payload, after: withCatalogDefaults(after) },
      },
      legacy: !("metadata_revision" in after),
    };
  }
  if (event.kind === "vault.document.version_appended") {
    const { before, after } = event.payload;
    return {
      event: {
        ...event,
        payload: {
          ...event.payload,
          before: withCatalogDefaults(before),
          after: withCatalogDefaults(after),
        },
      },
      legacy: !("metadata_revision" in after),
    };
  }
  return { event, legacy: false };
});
const inputSchema = z.strictObject({
  companyId: z.guid(),
  workspaceScope: workspaceScopeSchema,
  includePrivileged: z.boolean().default(false),
  cutoff: historyTimestamp,
  events: z.array(z.unknown()),
});

export type VaultHistoryEvent = z.infer<typeof eventSchema>["event"];
export type VaultDocumentHistoryState = z.infer<typeof catalogState>;
export type VaultVersionHistory = {
  receipt: z.infer<typeof versionReceipt>;
  extraction: Extract<
    VaultHistoryEvent,
    { kind: "vault.document.extraction_completed" }
  > | null;
  decisions: Extract<
    VaultHistoryEvent,
    { kind: "vault.document.term_decided" }
  >[];
};
export type VaultHistory = {
  companyId: string;
  workspaceScope: WorkspaceScope;
  cutoff: string;
  timeline: VaultHistoryEvent[];
  documents: {
    id: string;
    state: VaultDocumentHistoryState;
    versions: VaultVersionHistory[];
  }[];
};

type VersionEntry = {
  history: VaultVersionHistory;
  catalogTime: string;
  extraction: VaultVersionHistory["extraction"];
  decidedProposals: Set<number>;
};

const officeFormats = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

function invalidHistory(): never {
  throw new Error("Invalid vault history");
}

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

// Compare the same six-digit UTC keys as the company record replay.
function timestampKey(timestamp: string): string {
  const utc = timestamp.replace(/(?:Z|\+00:00)$/u, "");
  return `${utc.slice(0, 19)}.${utc.slice(20).padEnd(6, "0")}`;
}

function nextMicrosecondKey(time: string): string {
  const second = time.slice(0, 19);
  const microseconds = Number(time.slice(20));
  if (microseconds < 999_999) {
    return `${second}.${String(microseconds + 1).padStart(6, "0")}`;
  }

  // Only the whole second goes through Date for calendar rollover.
  const nextSecond = new Date(Date.parse(`${second}Z`) + 1_000);
  return nextSecond.toISOString().replace(".000Z", ".000000");
}

function sameId(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function withCatalogDefaults(
  state: VaultDocumentHistoryState | z.infer<typeof legacyState>,
): VaultDocumentHistoryState {
  return "metadata_revision" in state
    ? state
    : { ...state, metadata_revision: 1, tags: [] };
}

function catalogKey(state: VaultDocumentHistoryState): string {
  return JSON.stringify([state.title, state.folder, state.tags]);
}

function versionKey(version: VaultVersionHistory["receipt"]): string {
  return JSON.stringify([
    version.company_id.toLowerCase(),
    version.document_id.toLowerCase(),
    version.document_version_id.toLowerCase(),
    version.version_number,
    version.media_type,
    version.size_bytes,
    timestampKey(version.created_at),
    version.created_by.toLowerCase(),
  ]);
}

export function replayVaultHistory(input: {
  companyId: string;
  workspaceScope: WorkspaceScope;
  includePrivileged?: boolean;
  cutoff: string;
  events: readonly unknown[];
}): VaultHistory {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) invalidHistory();
  const { companyId, workspaceScope, includePrivileged, cutoff, events } =
    parsed.data;
  if (includePrivileged && workspaceScope !== "legal") invalidHistory();

  const seen = new Set<string>();
  const ordered: {
    event: VaultHistoryEvent;
    time: string;
    id: string;
    legacy: boolean;
  }[] = [];
  for (const row of events) {
    const scope = eventScope.safeParse(row);
    if (
      !scope.success ||
      !sameId(scope.data.company_id, companyId) ||
      scope.data.workspace_scope !== workspaceScope
    ) {
      invalidHistory();
    }
    if (scope.data.privileged && !includePrivileged) {
      if (workspaceScope !== "legal") invalidHistory();
      continue;
    }
    const parsedEvent = eventSchema.safeParse(row);
    if (!parsedEvent.success) invalidHistory();
    const { event, legacy } = parsedEvent.data;
    const id = event.id.toLowerCase();
    if (seen.has(id)) invalidHistory();
    seen.add(id);
    ordered.push({ event, id, time: timestampKey(event.created_at), legacy });
  }
  ordered.sort(
    (left, right) =>
      compareText(left.time, right.time) || compareText(left.id, right.id),
  );

  const cutoffKey = timestampKey(cutoff);
  const states = new Map<
    string,
    { state: VaultDocumentHistoryState; time: string; legacy: boolean }
  >();
  const versions = new Map<string, VersionEntry>();
  const documents = new Map<string, VaultHistory["documents"][number]>();

  for (const { event, time, legacy } of ordered) {
    if (
      event.kind === "vault.document.extraction_completed" ||
      event.kind === "vault.document.term_decided"
    )
      continue;
    const { record_id, source, before, after } = event.payload;
    const documentId = record_id.toLowerCase();
    const receipt = after.latest_version;
    const versionId = receipt.document_version_id.toLowerCase();
    const previousEntry = states.get(documentId);
    const versionTime = timestampKey(receipt.created_at);
    if (
      !sameId(source.document_id, record_id) ||
      !sameId(source.document_version_id, receipt.document_version_id) ||
      !sameId(receipt.company_id, companyId) ||
      !sameId(receipt.document_id, record_id) ||
      after.workspace_scope !== workspaceScope ||
      after.privileged !== event.privileged ||
      versionTime > time
    )
      invalidHistory();

    if (before === null) {
      if (
        previousEntry ||
        receipt.version_number !== 1 ||
        after.metadata_revision !== 1 ||
        after.tags.length !== 0 ||
        versionTime !== time
      )
        invalidHistory();
    } else {
      if (
        !previousEntry ||
        time <= previousEntry.time ||
        (legacy && !previousEntry.legacy)
      )
        invalidHistory();
      const previous = previousEntry.state;
      if (
        previous.privileged !== event.privileged ||
        before.privileged !== event.privileged ||
        before.workspace_scope !== workspaceScope ||
        before.metadata_revision !== previous.metadata_revision ||
        catalogKey(before) !== catalogKey(previous) ||
        versionKey(before.latest_version) !==
          versionKey(previous.latest_version)
      )
        invalidHistory();

      if (event.kind === "vault.document.metadata_edited") {
        if (
          after.metadata_revision !== before.metadata_revision + 1 ||
          catalogKey(after) === catalogKey(before) ||
          versionKey(receipt) !== versionKey(before.latest_version)
        )
          invalidHistory();
      } else {
        const catalogFloor = legacy
          ? versionTime
          : nextMicrosecondKey(previousEntry.time);
        const appendTime =
          versionTime >= catalogFloor ? versionTime : catalogFloor;
        if (
          receipt.version_number !== before.latest_version.version_number + 1 ||
          after.metadata_revision !== before.metadata_revision ||
          catalogKey(after) !== catalogKey(before) ||
          versionTime <= timestampKey(before.latest_version.created_at) ||
          time !== appendTime
        )
          invalidHistory();
      }
    }

    states.set(documentId, { state: after, time, legacy });
    if (event.kind === "vault.document.metadata_edited") {
      if (time <= cutoffKey) documents.get(documentId)!.state = after;
      continue;
    }

    if (
      versions.has(versionId) ||
      !sameId(event.created_by, receipt.created_by)
    )
      invalidHistory();
    const history: VaultVersionHistory = {
      receipt,
      extraction: null,
      decisions: [],
    };
    versions.set(versionId, {
      history,
      catalogTime: time,
      extraction: null,
      decidedProposals: new Set(),
    });
    if (time > cutoffKey) continue;
    const document = documents.get(documentId);
    if (document) {
      document.state = after;
      document.versions.push(history);
    } else {
      documents.set(documentId, {
        id: record_id,
        state: after,
        versions: [history],
      });
    }
  }

  // Evidence can precede its prerequisites by wall-clock time. A selection must include both.
  for (const { event, time } of ordered) {
    if (event.kind !== "vault.document.extraction_completed") continue;
    const { record_id, source, after } = event.payload;
    const version = versions.get(source.document_version_id.toLowerCase());
    const document = states.get(source.document_id.toLowerCase())?.state;
    if (
      !version ||
      (time <= cutoffKey && version.catalogTime > cutoffKey) ||
      !document ||
      event.privileged ||
      document.privileged ||
      !sameId(source.document_id, version.history.receipt.document_id) ||
      !sameId(record_id, source.document_version_id) ||
      version.extraction ||
      !sameId(event.created_by, version.history.receipt.created_by)
    )
      invalidHistory();

    const mediaType = version.history.receipt.media_type;
    if (
      mediaType === "application/pdf"
        ? after.has_pdf
        : !officeFormats.has(mediaType) || !after.has_pdf
    )
      invalidHistory();
    version.extraction = event;
    if (time <= cutoffKey) version.history.extraction = event;
  }

  const decisionIds = new Set<string>();
  for (const { event, time } of ordered) {
    if (event.kind !== "vault.document.term_decided") continue;
    const { record_id, source, after } = event.payload;
    const decisionId = record_id.toLowerCase();
    const version = versions.get(source.document_version_id.toLowerCase());
    if (
      !version?.extraction ||
      (time <= cutoffKey && !version.history.extraction) ||
      event.privileged ||
      !sameId(source.document_id, version.history.receipt.document_id) ||
      after.proposal_index >= version.extraction.payload.after.proposal_count ||
      version.decidedProposals.has(after.proposal_index) ||
      decisionIds.has(decisionId)
    )
      invalidHistory();

    decisionIds.add(decisionId);
    version.decidedProposals.add(after.proposal_index);
    if (time <= cutoffKey) version.history.decisions.push(event);
  }

  return {
    companyId,
    workspaceScope,
    cutoff,
    timeline: ordered
      .filter(({ time }) => time <= cutoffKey)
      .map(({ event }) => event),
    documents: [...documents.values()],
  };
}
