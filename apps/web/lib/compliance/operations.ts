import "server-only";

import { z } from "zod";
import { getVaultVersion } from "../vault/listing";
import {
  ObligationError,
  parse,
  withComplianceSession,
  type ComplianceReadControls,
  type ComplianceSession,
} from "./access";
import {
  companyTarget,
  evidenceSelection,
  grantsCompliance,
  listInput,
  obligationFields,
  obligationRow,
  obligationSelection,
  obligationTarget,
  ownerRow,
} from "./schemas";

export type Obligation = z.output<typeof obligationRow>;
export type ObligationCompanyTarget = Readonly<z.input<typeof companyTarget>>;
export type ObligationTarget = Readonly<z.input<typeof obligationTarget>>;

const columns =
  "id,company_id,title,kind,cadence,due_on,owner_id,status,source_type,rule_reference,source_citation,last_reviewed_on,evidence_document_id,evidence_document_version_id,completed_at,completed_by,revision,created_at,updated_at,created_by";
const ownerPageSize = 100;
const ownerPage = z.array(ownerRow).max(ownerPageSize);

function obligationParams(companyId: string) {
  return new URLSearchParams({
    select: columns,
    company_id: `eq.${companyId}`,
  });
}

function position(row: Obligation) {
  return { dueOn: row.due_on, id: row.id };
}

export async function listObligations(
  input: z.input<typeof listInput> = {},
  controls?: ComplianceReadControls,
) {
  const { limit, cursor, status } = parse(listInput, input, "invalid_request");
  return withComplianceSession(
    async ({ access, request }) => {
      const params = obligationParams(access.companyId);
      params.set("order", "due_on.asc,id.asc");
      if (controls) params.set("source_type", "eq.manual");
      params.set("limit", String(limit + 1));
      if (status) params.set("status", `eq.${status}`);
      if (cursor) {
        const { dueOn, id } = cursor;
        params.set(
          "or",
          `(due_on.gt.${dueOn},and(due_on.eq.${dueOn},id.gt.${id}))`,
        );
      }

      const rows = parse(
        z.array(obligationRow).max(limit + 1),
        await request("obligations", params),
      );
      let previous = cursor;
      const seen = new Set<string>();
      for (const row of rows) {
        if (
          row.company_id !== access.companyId ||
          (status && row.status !== status) ||
          seen.has(row.id) ||
          (previous &&
            (row.due_on < previous.dueOn ||
              (row.due_on === previous.dueOn && row.id <= previous.id)))
        ) {
          throw new ObligationError("unavailable");
        }
        previous = position(row);
        seen.add(row.id);
      }
      return {
        items: rows.slice(0, limit),
        nextCursor: rows.length > limit ? position(rows[limit - 1]) : null,
      };
    },
    controls,
  );
}

async function readObligation(
  { access, request }: ComplianceSession,
  obligationId: string,
) {
  const params = obligationParams(access.companyId);
  params.set("id", `eq.${obligationId}`);
  params.set("limit", "2");
  const [row] = parse(
    z.array(obligationRow).max(1),
    await request("obligations", params),
  );
  if (row && (row.id !== obligationId || row.company_id !== access.companyId)) {
    throw new ObligationError("unavailable");
  }
  return row ?? null;
}

export async function getObligation(
  input: z.input<typeof obligationSelection>,
  controls?: ComplianceReadControls,
) {
  const { obligationId } = parse(obligationSelection, input, "invalid_request");
  return withComplianceSession(
    (session) => readObligation(session, obligationId),
    controls,
  );
}

function requireCompany({ access }: ComplianceSession, companyId: string) {
  if (companyId !== access.companyId) throw new ObligationError("not_found");
}

async function readDisplayedOpen(
  session: ComplianceSession,
  target: ObligationTarget,
) {
  requireCompany(session, target.companyId);
  const row = await readObligation(session, target.obligationId);
  if (!row || row.status !== "open" || row.revision !== target.revision) {
    throw new ObligationError("conflict");
  }
  return row;
}

export async function getObligationOwnerChoices(
  displayed?: ObligationCompanyTarget | ObligationTarget,
) {
  const target =
    displayed && "obligationId" in displayed
      ? parse(obligationTarget, displayed, "invalid_request")
      : undefined;
  const company =
    target ?? (displayed && parse(companyTarget, displayed, "invalid_request"));
  return withComplianceSession(async (session) => {
    const { access, request } = session;
    if (company) requireCompany(session, company.companyId);
    const current = target ? await readDisplayedOpen(session, target) : null;
    const self = { userId: access.userId, label: "You" };
    if (access.role !== "admin") {
      // Membership RLS permits no lookup of a different current owner's eligibility.
      return current && current.owner_id !== access.userId
        ? [self, { userId: current.owner_id, label: "Current owner" }]
        : [self];
    }

    const owners: (typeof self)[] = [];
    const params = new URLSearchParams({
      select: "user_id,email,role,workspace_scopes",
      order: "user_id.asc",
      limit: String(ownerPageSize),
    });
    let cursor = "";
    // PostgREST may cap a page below the requested size. Stop only on an empty page.
    while (true) {
      const page = parse(
        ownerPage,
        await request("rpc/list_company_membership_access", params, {
          p_company_id: access.companyId,
        }),
      );
      if (page.length === 0) break;
      for (const owner of page) {
        if (owner.user_id <= cursor) throw new ObligationError("unavailable");
        cursor = owner.user_id;
        if (cursor !== access.userId && grantsCompliance(owner)) {
          owners.push({ userId: cursor, label: owner.email || cursor });
        }
      }
      params.set("user_id", `gt.${cursor}`);
    }

    // Check the actor by company and user independently of every roster page.
    if ((await session.readActorMembership()).role !== "admin")
      throw new ObligationError("forbidden");
    return [self, ...owners.sort((a, b) => a.label.localeCompare(b.label))];
  });
}

const detailKeys = obligationFields.keyof().options;

function matchesFields(
  row: Obligation,
  fields: z.output<typeof obligationFields>,
) {
  return detailKeys.every((key) => row[key] === fields[key]);
}

function matchesCreation(row: Obligation, original: Obligation) {
  return (
    row.id === original.id &&
    row.created_by === original.created_by &&
    row.created_at === original.created_at
  );
}

// The render-time server action closure supplies the company and displayed edit target.
export async function saveObligation(
  displayed: ObligationCompanyTarget | ObligationTarget,
  submitted: unknown,
) {
  const target = parse(
    z.union([companyTarget, obligationTarget]),
    displayed,
    "invalid_request",
  );
  const fields = parse(obligationFields, submitted, "invalid_request");
  return withComplianceSession(async (session) => {
    const { access, request } = session;
    requireCompany(session, target.companyId);
    const current =
      "obligationId" in target
        ? await readDisplayedOpen(session, target)
        : null;
    if (
      access.role !== "admin" &&
      fields.owner_id !== access.userId &&
      fields.owner_id !== current?.owner_id
    ) {
      throw new ObligationError("owner_unavailable");
    }

    const saved = parse(
      obligationRow,
      await request("rpc/save_obligation", new URLSearchParams(), {
        p_company_id: access.companyId,
        p_title: fields.title,
        p_kind: fields.kind,
        p_cadence: fields.cadence,
        p_due_on: fields.due_on,
        p_owner_id: fields.owner_id,
        p_rule_reference: fields.rule_reference,
        p_source_citation: fields.source_citation,
        p_last_reviewed_on: fields.last_reviewed_on,
        ...(current && {
          p_id: current.id,
          p_expected_revision: current.revision,
        }),
      }),
    );
    const changed = current && !matchesFields(current, fields);
    if (
      saved.company_id !== access.companyId ||
      saved.status !== "open" ||
      !matchesFields(saved, fields) ||
      (current
        ? !matchesCreation(saved, current) ||
          saved.revision !== current.revision + (changed ? 1 : 0) ||
          (changed
            ? saved.updated_at <= current.updated_at
            : saved.updated_at !== current.updated_at)
        : saved.revision !== 1 || saved.created_by !== access.userId)
    ) {
      throw new ObligationError("unavailable");
    }
    return saved;
  });
}

async function readEvidence(
  { access }: ComplianceSession,
  selection: z.output<typeof evidenceSelection>,
) {
  const { documentId, versionId } = selection;
  const resolved = await getVaultVersion({
    workspaceScope: "compliance",
    documentId,
    versionId,
  });
  if (!resolved) return null;
  const { document, version } = resolved;
  if (
    document.company_id !== access.companyId ||
    document.id !== documentId ||
    document.workspace_scope !== "compliance" ||
    document.privileged ||
    version.company_id !== access.companyId ||
    version.id !== versionId ||
    version.document_id !== documentId
  ) {
    throw new ObligationError("unavailable");
  }
  return {
    documentId,
    versionId,
    title: document.title,
    versionNumber: version.version_number,
  };
}

export async function resolveObligationEvidence(
  input: z.input<typeof obligationSelection>,
) {
  const { obligationId } = parse(obligationSelection, input, "invalid_request");
  return withComplianceSession(async (session) => {
    const row = await readObligation(session, obligationId);
    if (!row || row.status === "open") return null;
    return readEvidence(session, {
      documentId: row.evidence_document_id,
      versionId: row.evidence_document_version_id,
    });
  });
}

// The render-time server action closure supplies the displayed close target.
export async function closeObligation(
  displayed: ObligationTarget,
  submitted: unknown,
) {
  const target = parse(obligationTarget, displayed, "invalid_request");
  const evidence = parse(evidenceSelection, submitted, "invalid_request");
  return withComplianceSession(async (session) => {
    const { access, request } = session;
    const current = await readDisplayedOpen(session, target);
    if (!(await readEvidence(session, evidence)))
      throw new ObligationError("evidence_unavailable");

    const closed = parse(
      obligationRow,
      await request("rpc/close_obligation", new URLSearchParams(), {
        p_company_id: access.companyId,
        p_id: current.id,
        p_expected_revision: current.revision,
        p_evidence_document_id: evidence.documentId,
        p_evidence_document_version_id: evidence.versionId,
      }),
    );
    if (
      closed.company_id !== access.companyId ||
      closed.status !== "completed" ||
      !matchesCreation(closed, current) ||
      !matchesFields(closed, current) ||
      closed.revision !== current.revision + 1 ||
      closed.updated_at <= current.updated_at ||
      closed.completed_by !== access.userId ||
      closed.evidence_document_id !== evidence.documentId ||
      closed.evidence_document_version_id !== evidence.versionId
    ) {
      throw new ObligationError("unavailable");
    }
    return closed;
  });
}
