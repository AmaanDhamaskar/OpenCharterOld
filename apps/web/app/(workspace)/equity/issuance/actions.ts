import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { randomUUID } from "node:crypto";
import { ConvertibleFieldsError } from "../../../../lib/equity/convertible-fields";
import {
  listEquityEvidenceChoices,
  verifyEquityEvidenceChoices,
} from "../../../../lib/equity/evidence-picker";
import {
  buildNativeIssuanceBytes,
  EquityIssuanceError,
} from "../../../../lib/equity/issuance-builders";
import {
  EquityLedgerReadError,
  readBoundEquityLedger,
} from "../../../../lib/equity/ledger-read";
import { recoverEquityProposal } from "../../../../lib/equity/proposal-recovery";
import {
  EquityProposalSubmissionError,
  submitEquityProposal,
} from "../../../../lib/equity/proposal-submission";
import { availableKinds, issuanceChoices } from "./choices";
import type {
  EvidencePage,
  IssuanceKind,
  IssuancePreview,
  SubmissionOutcome,
} from "./contract";
import { IssuanceInputError, readIssuanceInput } from "./input";

type Selection = Awaited<ReturnType<typeof readBoundEquityLedger>>["selection"];

const unavailable = "Equity issuance is unavailable. Reload and try again.";
const changed =
  "The ledger or your Equity access changed. Reload to review current records.";

export function canProposeIssuance({ role, workspaceScopes }: Selection) {
  return getEquityPermissions({ role, workspace_scopes: workspaceScopes })
    .canProposeLedgerChange;
}

function failure(error: unknown) {
  if (
    error instanceof IssuanceInputError ||
    error instanceof ConvertibleFieldsError ||
    error instanceof EquityIssuanceError
  )
    return error.message;
  if (
    (error instanceof EquityLedgerReadError ||
      error instanceof EquityProposalSubmissionError) &&
    ["changed", "forbidden", "unauthenticated"].includes(error.code)
  )
    return changed;
  return unavailable;
}

export function prepareIssuance(selection: Selection) {
  async function evidenceAction(page: number): Promise<EvidencePage | null> {
    "use server";

    try {
      return await listEquityEvidenceChoices({ selection, page });
    } catch {
      return null;
    }
  }

  async function previewAction(
    kind: IssuanceKind,
    form: FormData,
  ): Promise<IssuancePreview> {
    "use server";

    if (!(form instanceof FormData))
      return { message: "Check the issuance proposal fields." };
    try {
      const ledger = await readBoundEquityLedger({
        mode: "continuation",
        selection,
      });
      if (!canProposeIssuance(ledger.selection)) return { message: changed };
      const { snapshot } = ledger;
      const choices = issuanceChoices(snapshot);
      if (!availableKinds(choices).includes(kind))
        return { message: "Choose an available issuance type." };

      const ids = {
        issuance: randomUUID(),
        security: randomUUID(),
        financing: randomUUID(),
      };
      const input = readIssuanceInput(kind, form, choices, ids);
      const { issuance, financing } = input;
      const bytes = buildNativeIssuanceBytes(
        snapshot,
        new Date().toISOString().slice(0, 10),
        new TextEncoder().encode(
          JSON.stringify({
            companyId: snapshot.companyId,
            revision: snapshot.revision,
            issuances: issuance ? [issuance] : [],
            financings: financing ? [financing] : [],
          }),
        ),
      );

      if (
        input.evidence &&
        !input.evidence.instrument &&
        !input.evidence.consent &&
        !(await evidenceAction(0))
      )
        return { message: "Evidence choices are unavailable. Try again." };

      const evidence = input.evidence
        ? await verifyEquityEvidenceChoices(
            { selection, choices: [input.evidence] },
            [ids.issuance],
          ).catch(() => null)
        : [];
      if (evidence === null)
        return {
          message:
            "An evidence version is unavailable or your Equity access changed. Reload and check the exact versions.",
        };

      const submissionId = randomUUID();

      async function confirmAction(): Promise<SubmissionOutcome> {
        "use server";

        try {
          const result = await submitEquityProposal({
            kind: "native",
            bytes,
            selection,
            submissionId,
            evidence,
          });
          return { status: "proposed", requestId: result.receipt.request_id };
        } catch (error) {
          if (
            error instanceof EquityProposalSubmissionError &&
            error.code === "uncertain"
          )
            return { status: "uncertain", submissionId };
          return { status: "error", message: failure(error) };
        }
      }

      function evidenceIdentity(kind: "instrument" | "consent") {
        const link = evidence?.find((entry) => entry.kind === kind);
        return link
          ? `Document ${link.document_id} · Version ${link.document_version_id}`
          : null;
      }

      return {
        source: new TextDecoder().decode(bytes),
        revision: selection.revision,
        evidence: issuance
          ? {
              instrument: evidenceIdentity("instrument"),
              consent: evidenceIdentity("consent"),
            }
          : null,
        submissionId,
        confirmAction,
      };
    } catch (error) {
      return { message: failure(error) };
    }
  }

  async function recoveryAction(submissionId: string) {
    "use server";

    return recoverEquityProposal({
      company_id: selection.companyId,
      actor_id: selection.userId,
      membership_id: selection.membershipId,
      membership_updated_at: selection.membershipUpdatedAt,
      submission_id: submissionId,
      intent: "post_native",
    });
  }

  return { previewAction, evidenceAction, recoveryAction };
}
