import "server-only";

import { notFound, redirect } from "next/navigation";
import {
  getComplianceAccess,
  ObligationError,
  type ComplianceReadControls,
} from "../../../../lib/compliance/access";
import {
  getObligationOwnerChoices,
  listObligations,
} from "../../../../lib/compliance/operations";
import {
  listVaultDocuments,
  listVaultVersions,
} from "../../../../lib/vault/listing";
import { readVaultRoute, vaultPath } from "../../../../lib/vault/paths";
import type {
  Choice,
  Choices,
  EvidenceChoice,
} from "../../record/appointments/inputs";
import type {
  ObligationCursor,
  ObligationPage,
  Owner,
  StatusFilter,
} from "./model";

export type ComplianceAccess = Awaited<ReturnType<typeof getComplianceAccess>>;

export function handleReadError(error: unknown) {
  if (!(error instanceof ObligationError)) throw error;
  if (error.code === "unauthenticated") redirect("/sign-in");
  if (error.code === "forbidden" || error.code === "not_found") notFound();
  return undefined;
}

export function ownerLabel(
  access: ComplianceAccess,
  ownerId: string,
  owners: readonly Owner[],
) {
  if (ownerId === access.userId) return "You";
  if (access.role !== "admin") return "Assigned owner";
  return (
    owners.find((owner) => owner.userId === ownerId)?.label ??
    "Owner unavailable"
  );
}

export async function readObligationPage(
  companyId: string,
  status: StatusFilter,
  cursor?: ObligationCursor,
): Promise<ObligationPage> {
  const access = await getComplianceAccess();
  if (access.companyId !== companyId) throw new ObligationError("forbidden");
  const [{ items, nextCursor }, owners] = await Promise.all([
    listObligations({ status, cursor }),
    access.role === "admin" ? getObligationOwnerChoices({ companyId }) : [],
  ]);
  if (items.some((item) => item.company_id !== companyId))
    throw new ObligationError("forbidden");

  return {
    items: items.map(
      ({ id, title, kind, cadence, due_on, status, owner_id }) => ({
        id,
        title,
        kind,
        cadence,
        due_on,
        status,
        owner: ownerLabel(access, owner_id, owners),
      }),
    ),
    nextCursor,
  };
}

export function evidenceDocumentLabel(title: string, documentId: string) {
  return `${title} · Document ${documentId}`;
}

export function evidenceVersionLabel(
  title: string,
  documentId: string,
  versionNumber: number,
) {
  return `${evidenceDocumentLabel(title, documentId)} · Version ${versionNumber}`;
}

async function sameComplianceCompany(
  companyId: string,
  controls?: ComplianceReadControls,
) {
  return (controls ?? (await getComplianceAccess())).companyId === companyId;
}

export function vaultReadControls(controls?: ComplianceReadControls) {
  return (
    controls && {
      expectedUserId: controls.userId,
      expectedBearer: controls.bearer,
      signal: controls.signal,
      checkBeforeFetch: controls.checkBeforeFetch,
      requestFetch: controls.requestFetch,
    }
  );
}

export async function readEvidenceDocuments(
  companyId: string,
  after?: string,
  controls?: ComplianceReadControls,
): Promise<Choices<Choice> | null> {
  const route = readVaultRoute(undefined, { after });
  if (
    route?.type !== "catalog" ||
    !(await sameComplianceCompany(companyId, controls))
  ) {
    return null;
  }
  const { items, nextCursor } = await listVaultDocuments(
    {
      workspaceScope: "compliance",
      expectedCompanyId: companyId,
      cursor: route.after,
    },
    vaultReadControls(controls),
  );
  return {
    items: items
      .filter((doc) => !doc.privileged)
      .map((doc) => ({
        id: doc.id,
        label: evidenceDocumentLabel(doc.title, doc.id),
      })),
    next: nextCursor && `${nextCursor.createdAt}~${nextCursor.id}`,
  };
}

export async function readEvidenceVersions(
  companyId: string,
  documentId: string,
  before?: string,
  controls?: ComplianceReadControls,
): Promise<Choices<EvidenceChoice> | null> {
  const route = readVaultRoute([documentId], { before });
  if (
    route?.type !== "history" ||
    !(await sameComplianceCompany(companyId, controls))
  ) {
    return null;
  }
  const result = await listVaultVersions(
    {
      workspaceScope: "compliance",
      expectedCompanyId: companyId,
      documentId: route.documentId,
      cursor: route.before,
    },
    vaultReadControls(controls),
  );
  if (!result || result.document.privileged) return null;
  return {
    items: result.items.map((version) => ({
      id: version.id,
      label: `Version ${version.version_number}`,
      href: vaultPath("compliance", {
        documentId: route.documentId,
        versionId: version.id,
      }),
      linkLabel: evidenceVersionLabel(
        result.document.title,
        route.documentId,
        version.version_number,
      ),
    })),
    next: result.nextCursor === null ? null : String(result.nextCursor),
  };
}
