import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { randomUUID } from "node:crypto";
import {
  listEquityEvidenceChoices,
  verifyEquityEvidenceChoices,
} from "../../../../lib/equity/evidence-picker";
import { prepareNativeLifecycle } from "../../../../lib/equity/lifecycle-builders";
import {
  EquityLedgerReadError,
  readBoundEquityLedgerWithEvidence,
} from "../../../../lib/equity/ledger-read";
import { recoverEquityProposal } from "../../../../lib/equity/proposal-recovery";
import {
  EquityProposalSubmissionError,
  submitEquityProposal,
} from "../../../../lib/equity/proposal-submission";
import { changeChoices } from "./choices";
import type {
  ChangePreview,
  EvidencePage,
  SubmissionOutcome,
} from "./contract";
import { ChangeInputError, readChangeInput } from "./input";

type Selection = Awaited<
  ReturnType<typeof readBoundEquityLedgerWithEvidence>
>["selection"];

const changed =
  "The ledger or your Equity access changed. Reload to review current records.";
const unavailable = "Equity changes are unavailable. Reload and try again.";

function failure(error: unknown) {
  if (error instanceof ChangeInputError) return error.message;
  if (
    (error instanceof EquityLedgerReadError ||
      error instanceof EquityProposalSubmissionError) &&
    ["changed", "forbidden", "unauthenticated"].includes(error.code)
  )
    return changed;
  return unavailable;
}

const replayMessages = {
  changed,
  invalid_input: "Check the date and exact OCF event and issuance terms.",
  replay_failed:
    "This change cannot be replayed. Check the source's available balance, dated terms and resulting issuances.",
  duplicate_plan_adjustment:
    "This plan already has a reserve adjustment on that effective date.",
  event_order: "The recorded events on this date have an ambiguous order.",
  conversion_trigger_date_mismatch:
    "The effective date is outside the recorded conversion trigger dates.",
  unsupported_vesting:
    "The recorded vesting terms or same-date events do not support this change.",
};

export function prepareChanges(selection: Selection) {
  async function evidenceAction(page: number): Promise<EvidencePage | null> {
    "use server";

    try {
      return await listEquityEvidenceChoices({ selection, page });
    } catch {
      return null;
    }
  }

  async function previewAction(form: FormData): Promise<ChangePreview> {
    "use server";

    if (!(form instanceof FormData))
      return { message: "Check the change proposal fields." };
    try {
      const { snapshot, selection: verified } =
        await readBoundEquityLedgerWithEvidence(
          { mode: "continuation", selection },
          decodeProposalJsonBytes,
        );
      if (
        !getEquityPermissions({
          role: verified.role,
          workspace_scopes: verified.workspaceScopes,
        }).canProposeLedgerChange
      )
        return { message: changed };

      const input = readChangeInput(
        form,
        changeChoices(snapshot),
        { companyId: snapshot.companyId, revision: snapshot.revision },
        randomUUID(),
      );
      if (
        input.evidenceChoices.every(
          ({ instrument, consent }) => !instrument && !consent,
        ) &&
        !(await evidenceAction(0))
      )
        return { message: "Evidence choices are unavailable. Try again." };
      const evidence = await verifyEquityEvidenceChoices(
        {
          selection,
          choices: input.evidenceChoices,
        },
        input.transactionIds,
      ).catch(() => null);
      if (evidence === null)
        return {
          message:
            "An evidence version is unavailable or your Equity access changed. Reload and check the exact versions.",
        };

      const timestamp = new Date().toISOString();
      const prepared = prepareNativeLifecycle(
        snapshot,
        {
          as_of: timestamp.slice(0, 10),
          generated_at: timestamp.slice(0, 19) + "Z",
        },
        new TextEncoder().encode(JSON.stringify({ ...input.draft, evidence })),
      );
      if (!prepared.ok) return { message: replayMessages[prepared.code] };

      const submissionId = randomUUID();
      const bytes = prepared.bytes;
      const verifiedEvidence = prepared.evidence;

      async function confirmAction(): Promise<SubmissionOutcome> {
        "use server";

        try {
          const result = await submitEquityProposal({
            kind: "native",
            bytes,
            selection,
            submissionId,
            evidence: verifiedEvidence,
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

      const { preview } = prepared;
      const issuer = snapshot.objects.find(
        ({ payload }) => payload.object_type === "ISSUER",
      )?.payload.legal_name;
      return {
        source: new TextDecoder().decode(bytes),
        priorObjectId: input.source.objectId,
        company: typeof issuer === "string" ? issuer : snapshot.companyId,
        revision: selection.revision,
        asOf: preview.asOf,
        transactionIds: preview.transactionIds,
        evidence: preview.evidence.filter(
          ({ transaction_row_id }) => transaction_row_id === null,
        ),
        effects: preview.effects,
        findings: preview.checks.findings,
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

  return { evidenceAction, previewAction, recoveryAction };
}
