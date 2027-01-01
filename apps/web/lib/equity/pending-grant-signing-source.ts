import "server-only";

import {
  getEquityPermissions,
  membershipRoleSchema,
  workspaceScopeSchema,
  workspaceScopesSchema,
} from "@opencharter/core";
import {
  decodeOcfJsonBytes,
  previewEquityPosting,
} from "@opencharter/equity/server";
import { validateOcfObject } from "@opencharter/equity/validation";
import { createHash } from "node:crypto";
import { isDeepStrictEqual, types } from "node:util";
import { z } from "zod";
import { evidenceIdSchema } from "./evidence-picker-catalog";
import {
  buildNativeIssuanceBytes,
  EquityIssuanceError,
  readNativeIssuanceDraft,
} from "./issuance-builders";
import { id as issuanceId } from "./issuance-builders/terms";
import type { readBoundEquityLedgerWithEvidence } from "./ledger-read";
import { comparableTimestamp } from "./scenario-share-input";

const instant = z
  .string()
  .max(32)
  .regex(/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .pipe(z.iso.datetime({ offset: true }));
const selection = z.strictObject({
  companyId: evidenceIdSchema,
  userId: evidenceIdSchema,
  membershipId: evidenceIdSchema,
  membershipUpdatedAt: instant,
  role: membershipRoleSchema,
  workspaceScopes: z
    .array(workspaceScopeSchema)
    .max(workspaceScopeSchema.options.length)
    .pipe(workspaceScopesSchema),
  revision: z
    .string()
    .regex(/^[1-9]\d{0,18}$/u)
    .refine((value) => value.length < 19 || value <= "9223372036854775806"),
});
const reference = {
  document_id: evidenceIdSchema,
  document_version_id: evidenceIdSchema,
};
const source = z.strictObject({
  ...reference,
  transaction_id: issuanceId,
});
const observation = z.strictObject({
  ...reference,
  company_id: evidenceIdSchema,
  workspace_scope: z.literal("equity"),
  privileged: z.literal(false),
});
const observations = z.tuple([
  observation.extend({ kind: z.literal("instrument") }),
  observation.extend({ kind: z.literal("consent") }),
]);
const request = z.strictObject({
  action: z.literal("prepare_pending_grant_signing_source"),
  companyId: evidenceIdSchema,
  grantId: evidenceIdSchema,
  grantRevisionId: evidenceIdSchema,
  grantRevisionNumber: z.int().min(1).max(2_147_483_647),
  proposer: selection,
  cutoff: instant,
  draftBytes: z.custom<Uint8Array>(types.isUint8Array),
  evidence: z.tuple([
    source.extend({ kind: z.literal("instrument") }),
    source.extend({ kind: z.literal("consent") }),
  ]),
});

type BoundLedger = Awaited<
  ReturnType<typeof readBoundEquityLedgerWithEvidence>
>;
type AuthorizedRead = {
  selection: BoundLedger["selection"];
  sources: Readonly<z.input<typeof observations>>;
};

type PreparationContext = {
  cutoff: string;
  original: AuthorizedRead;
  current: BoundLedger & Pick<AuthorizedRead, "sources">;
};

type FailureCode =
  | "invalid_request"
  | "changed"
  | "forbidden"
  | "invalid_evidence"
  | "invalid_issuance"
  | "invalid_preview"
  | "unavailable";

function fail(code: FailureCode) {
  return { ok: false, code } as const;
}

/** Prepare one T237 origin from independently authorized server reads. */
export function preparePendingGrantSigningSource(
  input: unknown,
  context: PreparationContext,
) {
  try {
    const parsed = request.safeParse(input);
    if (!parsed.success) return fail("invalid_request");
    const {
      companyId,
      grantId,
      grantRevisionId,
      grantRevisionNumber,
      proposer,
      draftBytes,
      evidence,
    } = parsed.data;
    const cutoff = instant.safeParse(context.cutoff);
    const original = selection.safeParse(context.original.selection);
    const current = selection.safeParse(context.current.selection);
    const { snapshot } = context.current;
    if (
      !cutoff.success ||
      !original.success ||
      !current.success ||
      comparableTimestamp(cutoff.data) !==
        comparableTimestamp(parsed.data.cutoff) ||
      proposer.companyId !== companyId ||
      snapshot.companyId !== companyId ||
      snapshot.revision !== proposer.revision ||
      !isDeepStrictEqual(proposer, original.data) ||
      !isDeepStrictEqual(proposer, current.data)
    ) {
      return fail("changed");
    }
    if (
      !getEquityPermissions({
        role: proposer.role,
        workspace_scopes: proposer.workspaceScopes,
      }).canProposeLedgerChange
    ) {
      return fail("forbidden");
    }

    const draft = readNativeIssuanceDraft(draftBytes);
    const checkedDraftBytes = new Uint8Array(draftBytes);
    const [issuance] = draft.issuances;
    if (
      draft.issuances.length !== 1 ||
      draft.financings.length !== 0 ||
      (issuance.kind !== "option" && issuance.kind !== "rsa")
    ) {
      return fail("invalid_issuance");
    }
    if (draft.companyId !== companyId || draft.revision !== proposer.revision)
      return fail("changed");

    const [instrument, consent] = evidence;
    if (
      instrument.document_id === consent.document_id ||
      instrument.document_version_id === consent.document_version_id ||
      evidence.some(({ transaction_id }) => transaction_id !== issuance.id)
    ) {
      return fail("invalid_evidence");
    }
    for (const read of [context.original, context.current]) {
      const observed = observations.safeParse(read.sources);
      if (
        !observed.success ||
        observed.data.some(
          (item, index) =>
            item.company_id !== companyId ||
            item.document_id !== evidence[index].document_id ||
            item.document_version_id !== evidence[index].document_version_id,
        )
      ) {
        return fail("invalid_evidence");
      }
    }

    const asOf = cutoff.data.slice(0, 10);
    const nativeSourceBytes = buildNativeIssuanceBytes(
      snapshot,
      asOf,
      checkedDraftBytes,
    );
    const decoded = decodeOcfJsonBytes(nativeSourceBytes);
    if (
      !decoded.ok ||
      !Array.isArray(decoded.value) ||
      decoded.value.length !== 1
    ) {
      return fail("invalid_issuance");
    }
    const object = validateOcfObject(decoded.value[0]);
    if (!object.ok) return fail("invalid_issuance");
    const { kind, ...terms } = issuance;
    const { object_type, issuance_type, compensation_type, ...nativeTerms } =
      object.value;
    const eligible =
      kind === "option"
        ? object_type === "TX_EQUITY_COMPENSATION_ISSUANCE" &&
          compensation_type === "OPTION" &&
          issuance_type === undefined
        : object_type === "TX_STOCK_ISSUANCE" &&
          issuance_type === "RSA" &&
          compensation_type === undefined;
    if (!eligible || !isDeepStrictEqual(terms, nativeTerms))
      return fail("invalid_issuance");

    const preview = previewEquityPosting(
      snapshot,
      {
        stage: "prepare",
        draft: {
          companyId,
          expectedRevision: proposer.revision,
          intent: "post_native",
          source: "native",
          objects: [object.value],
          importContext: null,
          evidence,
        },
      },
      { as_of: asOf, generated_at: cutoff.data.slice(0, 19) + "Z" },
    );
    if (!preview.ok) return fail("invalid_preview");

    const issuer = snapshot.objects.find((row) => row.object_type === "ISSUER");
    const stakeholder = snapshot.objects.find(
      (row) =>
        row.object_type === "STAKEHOLDER" &&
        row.ocf_id === issuance.stakeholder_id,
    );
    if (!issuer || !stakeholder) return fail("invalid_issuance");

    return {
      ok: true,
      value: {
        kind: "pending-equity-grant",
        companyId,
        proposer,
        nativeSourceBytes,
        evidence,
        binding: {
          grantId,
          grantRevisionId,
          grantRevisionNumber,
          ledgerRevision: proposer.revision,
          cutoff: cutoff.data,
          sourceReviewer: {
            userId: proposer.userId,
            membershipId: proposer.membershipId,
            membershipUpdatedAt: proposer.membershipUpdatedAt,
          },
          transactionId: issuance.id,
          securityId: issuance.security_id,
          issuerId: issuer.ocf_id,
          stakeholderId: stakeholder.ocf_id,
          stakeholderRowId: stakeholder.id,
          nativeSourceSha256: createHash("sha256")
            .update(nativeSourceBytes)
            .digest("hex"),
          sources: {
            instrument: {
              documentId: instrument.document_id,
              documentVersionId: instrument.document_version_id,
            },
            corporateConsent: {
              documentId: consent.document_id,
              documentVersionId: consent.document_version_id,
            },
          },
        },
      },
    } as const;
  } catch (error) {
    // Engine failures may carry OCF coordinates. Return only a fixed code.
    return fail(
      error instanceof EquityIssuanceError ? "invalid_issuance" : "unavailable",
    );
  }
}
