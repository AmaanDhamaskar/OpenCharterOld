import "server-only";

import Link from "next/link";
import { openPrivateScenario } from "../../../../lib/equity/private-scenario-reader";
import type { SavedScenariosScope } from "../../../../lib/equity/saved-scenarios";
import {
  readScenarioShare,
  recordScenarioShare,
  recoverScenarioShare,
  reviewScenarioShare,
} from "../../../../lib/equity/scenario-share-client";
import type {
  ShareActor,
  ShareAttempt,
  ShareReceipt,
} from "../../../../lib/equity/scenario-share-input";
import {
  allowsScenarioSharing,
  confirmedShare,
  getCurrentShareAuthority,
  prepareShareRequest,
  sameShareUser,
  scenarioSharingPath,
  shareHasExpired,
  shareRequestId,
} from "../../../../lib/equity/scenario-sharing";
import { SaveScenarioForm, type SaveFormOutcome } from "../simulator/save-form";
import { CopyScenarioLink, ShareReceiptControls } from "./copy-link";

const denied = { message: "This scenario share is unavailable." };
const uncertain = "The outcome is unknown. Check the exact request receipt.";
const buttons = {
  request: "Confirm share request",
  approve: "Approve read-only access",
  revoke: "Revoke access permanently",
};

function ShareScope({
  scope,
  name,
}: {
  scope: ShareAttempt["confirmation"]["scope"];
  name?: string;
}) {
  const details = [
    ["Company ID", scope.company_id],
    ["Request ID", scope.id],
    ["Scenario ID", scope.scenario_id],
    ["Ledger revision", scope.ledger_revision],
    ["Engine version", scope.engine_version],
    ["Owner user ID", scope.owner_id],
    ["Owner membership ID", scope.owner_membership_id],
    ["Owner membership version", scope.owner_membership_updated_at],
    ["Recipient user ID", scope.recipient_id],
    ["Recipient membership ID", scope.recipient_membership_id],
    ["Recipient membership version", scope.recipient_membership_updated_at],
    ["Expires (UTC)", scope.expires_at],
  ];
  if ("created_at" in scope) {
    details.push(["Requested (UTC)", scope.created_at]);
  }
  return (
    <>
      {name && (
        <p className="font-semibold">
          <bdi>{name}</bdi>
        </p>
      )}
      <dl className="grid min-w-0 gap-2 sm:grid-cols-2">
        {details.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="break-all text-text-secondary">
              <bdi>{value}</bdi>
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function ReceiptStatus({
  actor,
  receipt,
  expired,
}: {
  actor: ShareActor;
  receipt: ShareReceipt;
  expired: boolean;
}) {
  const { request, revocation, approval, eligible_to_open } = receipt;
  const canCopy = !expired && eligible_to_open;
  const status = revocation
    ? "Revoked permanently."
    : expired
      ? "Expired."
      : canCopy
        ? "Approved and eligible to open."
        : approval
          ? "Approval was recorded. Access is currently unavailable."
          : "Awaiting administrator approval.";
  async function getLink() {
    "use server";

    if (!(await allowsScenarioSharing())) return null;
    try {
      const current = await readScenarioShare({ actor, requestId: request.id });
      if (
        !current.eligible_to_open ||
        shareHasExpired(current.request.expires_at)
      ) {
        return null;
      }
      const query = new URLSearchParams({
        companyId: current.request.company_id,
        requestId: current.request.id,
      });
      return "/equity/shared?" + query;
    } catch {
      return null;
    }
  }

  return (
    <>
      <p role="status">{status}</p>
      {canCopy && <CopyScenarioLink getLink={getLink} />}
    </>
  );
}

function VerifiedShareReceipt({
  actor,
  receipt,
}: {
  actor: ShareActor;
  receipt: ShareReceipt;
}) {
  const expired = shareHasExpired(receipt.request.expires_at);
  return (
    <div className="grid min-w-0 gap-2">
      <label className="grid gap-1">
        Verified request ID
        <input className="oc-input" readOnly value={receipt.request.id} />
      </label>
      {!expired && !receipt.approval && !receipt.revocation && (
        <p>Give this request ID to a company administrator to review.</p>
      )}
      <ReceiptStatus actor={actor} receipt={receipt} expired={expired} />
    </div>
  );
}

function ShareRecovery({ attempt }: { attempt: ShareAttempt }) {
  async function recover(): Promise<SaveFormOutcome> {
    "use server";

    if (!(await allowsScenarioSharing())) return denied;
    const current = await getCurrentShareAuthority();
    if (!current || !sameShareUser(current.actor, attempt.actor)) return denied;
    const result = await recoverScenarioShare({
      actor: current.actor,
      attempt,
    });
    if (result.status !== "verified") return { message: uncertain };
    return {
      complete: true,
      message: "The matching receipt was verified.",
      content: (
        <VerifiedShareReceipt actor={current.actor} receipt={result.receipt} />
      ),
    };
  }

  return (
    <SaveScenarioForm
      label="Check exact receipt"
      button="Check receipt"
      action={recover}
    >
      <p className="break-all">Request ID {attempt.confirmation.scope.id}</p>
    </SaveScenarioForm>
  );
}

function ConfirmShare({
  attempt,
  name,
}: {
  attempt: ShareAttempt;
  name?: string;
}) {
  const { action, scope } = attempt.confirmation;
  const button = buttons[action];
  const recovery = <ShareRecovery attempt={attempt} />;

  async function confirm(form: FormData): Promise<SaveFormOutcome> {
    "use server";

    if (!(await allowsScenarioSharing())) return denied;
    if (!confirmedShare(form))
      return { message: "Confirm the displayed scope." };

    try {
      const result = await recordScenarioShare(attempt);
      if (result.status === "unknown") {
        return {
          complete: true,
          message: uncertain,
          content: <ShareRecovery attempt={attempt} />,
        };
      }
      return {
        complete: true,
        message: "The matching receipt was verified.",
        content: (
          <VerifiedShareReceipt
            actor={attempt.actor}
            receipt={result.receipt}
          />
        ),
      };
    } catch {
      return { ...denied, complete: true };
    }
  }

  return (
    <SaveScenarioForm
      label={button}
      button={button}
      action={confirm}
      recovery={recovery}
      recoveryMessage={uncertain}
    >
      <ShareScope scope={scope} name={name} />
      <label className="flex items-baseline gap-2">
        <input name="confirm" type="checkbox" value="yes" required />
        {action === "request"
          ? "Request administrator approval for this exact snapshot, recipient and expiry."
          : action === "approve"
            ? "Allow this recipient to open this exact snapshot until expiry or revocation."
            : "Permanently revoke this request and any access it grants."}
      </label>
    </SaveScenarioForm>
  );
}

export function RequestScenarioShare({
  scope,
  scenarioId,
}: {
  scope: SavedScenariosScope;
  scenarioId: string;
}) {
  async function prepare(form: FormData): Promise<SaveFormOutcome> {
    "use server";

    if (!(await allowsScenarioSharing())) return denied;
    const current = await getCurrentShareAuthority();
    if (
      !current?.permissions.canManagePrivateScenarios ||
      !sameShareUser(current.actor, scope)
    ) {
      return denied;
    }
    try {
      const { scenario } = await openPrivateScenario({ ...scope, scenarioId });
      const { envelope, ...metadata } = scenario;
      const attempt = prepareShareRequest(
        current.actor,
        { ...metadata, engine_version: envelope.engine_version },
        form,
      );
      return attempt
        ? {
            complete: true,
            content: <ConfirmShare attempt={attempt} name={metadata.name} />,
          }
        : {
            message:
              "Enter a recipient reference from this company and a future UTC expiry.",
          };
    } catch {
      return denied;
    }
  }

  return (
    <section className="grid min-w-0 gap-2" aria-label="Share private scenario">
      <h3 className="font-semibold">Share this snapshot</h3>
      <p>
        Ask the recipient to open{" "}
        <Link href={scenarioSharingPath} prefetch={false}>
          Scenario sharing
        </Link>{" "}
        and give you their current recipient reference.
      </p>
      <SaveScenarioForm
        label="Prepare share request"
        button="Review share request"
        action={prepare}
      >
        <label className="grid gap-1">
          Recipient reference
          <textarea
            className="oc-input"
            name="recipient"
            rows={3}
            maxLength={512}
            required
          />
        </label>
        <label className="grid gap-1">
          Expiry (UTC)
          <input
            className="oc-input"
            name="expiry"
            placeholder="2027-01-31T18:00:00Z"
            maxLength={32}
            required
          />
        </label>
      </SaveScenarioForm>
    </section>
  );
}

export function ManageScenarioShares({
  actor,
  canApprove,
}: {
  actor: ShareActor;
  canApprove: boolean;
}) {
  async function lookup(form: FormData): Promise<SaveFormOutcome> {
    "use server";

    const requestId = shareRequestId(form);
    if (!requestId || !(await allowsScenarioSharing())) return denied;

    try {
      const receipt = await readScenarioShare({ actor, requestId });
      const { request, approval, revocation } = receipt;
      const expired = shareHasExpired(request.expires_at);
      const reviewApproval =
        canApprove && !expired && !approval && !revocation
          ? reviewShareApproval(actor, request.id)
          : undefined;
      return {
        content: (
          <section aria-label="Share receipt" className="grid min-w-0 gap-3">
            <ShareReceiptControls
              status={
                <>
                  <ReceiptStatus
                    actor={actor}
                    receipt={receipt}
                    expired={expired}
                  />
                  <ShareScope scope={request} />
                </>
              }
              reviewApproval={reviewApproval}
              revocation={
                revocation ? undefined : (
                  <ConfirmShare
                    attempt={{
                      actor,
                      confirmation: { action: "revoke", scope: request },
                    }}
                  />
                )
              }
            />
          </section>
        ),
      };
    } catch {
      return denied;
    }
  }

  return (
    <div className="grid min-w-0 gap-5">
      <label className="grid gap-2">
        <span className="font-semibold">Your recipient reference</span>
        Give this reference to the scenario owner to identify your current
        company and Equity access.
        <textarea
          className="oc-input"
          value={JSON.stringify(actor)}
          rows={3}
          readOnly
        />
      </label>
      <SaveScenarioForm
        action={lookup}
        label="Find a share request"
        button="Check share status"
      >
        <label className="grid gap-1">
          Share request ID
          <input
            name="requestId"
            className="oc-input"
            maxLength={36}
            required
          />
        </label>
      </SaveScenarioForm>
    </div>
  );
}

function reviewShareApproval(actor: ShareActor, requestId: string) {
  return async function review(): Promise<SaveFormOutcome> {
    "use server";

    if (!(await allowsScenarioSharing())) return denied;
    try {
      const scope = await reviewScenarioShare({ actor, requestId });
      return {
        complete: true,
        content: (
          <ConfirmShare
            attempt={{ actor, confirmation: { action: "approve", scope } }}
          />
        ),
      };
    } catch {
      return { ...denied, complete: true };
    }
  };
}
