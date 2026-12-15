import { getEquityPermissions } from "@opencharter/core";
import { Button, EmptyState, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { getSessionUser } from "../../../../lib/auth/session";
import { requireWorkspaceMembership } from "../../../../lib/workspace/membership";
import { getWorkspace } from "../../../../lib/workspace/routes";
import { readInitialQueue } from "./review-actions";
import { ReviewQueue } from "./review-queue";

export default async function EquityReviewPage() {
  const { membership, view } = await requireWorkspaceMembership();
  const user = await getSessionUser();
  const canReview =
    user?.is_anonymous === false &&
    getEquityPermissions({
      role: membership.role,
      workspace_scopes: membership.workspace_scopes,
    }).canApproveLedgerChange;
  const queue = canReview
    ? await readInitialQueue(membership.company_id, user.id)
    : null;

  return (
    <>
      <PageHeader
        title="Equity posting review"
        action={
          getWorkspace(view, "equity") ? (
            <Link href="/equity" prefetch={false} className="oc-button">
              Back to Equity
            </Link>
          ) : undefined
        }
      />
      {canReview ? (
        queue ? (
          <ReviewQueue initial={queue} />
        ) : (
          <EmptyState
            title="Equity review is unavailable"
            description="Reload the review queue to check the current ledger and access."
            action={
              <form action="/equity/review">
                <Button type="submit" variant="quiet">
                  Reload review queue
                </Button>
              </form>
            }
          />
        )
      ) : (
        <EmptyState
          title="Administrator access required"
          description="A current company administrator can review and decide Equity posting requests."
        />
      )}
    </>
  );
}
