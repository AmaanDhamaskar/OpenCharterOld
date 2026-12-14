import {
  decideFromAction,
  readReviewFromAction,
} from "../../../lib/vault/term-review-actions";
import { verifiedDecisionSource } from "../../../lib/vault/term-review-presentation";
import {
  readVaultTermReview,
  type VaultTermReviewTarget,
} from "../../../lib/vault/term-review";
import { VaultTermReview } from "./vault-term-review";

export async function VaultVersionReview({
  target,
  privileged,
  canDecide,
  page,
  decisionId,
}: {
  target: VaultTermReviewTarget;
  privileged: boolean;
  canDecide: boolean;
  page: number;
  decisionId?: string;
}) {
  if (privileged) {
    return (
      <section className="mt-6" aria-labelledby="document-review-title">
        <h2 id="document-review-title" className="text-xl font-semibold">
          Document review
        </h2>
        <p className="text-text-secondary">
          Extracted review is unavailable for privileged documents.
        </p>
      </section>
    );
  }

  const initial = await readVaultTermReview(target, page);
  const source =
    decisionId && initial.ok
      ? verifiedDecisionSource(initial.review, decisionId)
      : null;
  if (decisionId && !source) {
    return (
      <section className="mt-6" aria-labelledby="document-review-title">
        <h2 id="document-review-title" className="text-xl font-semibold">
          Document review
        </h2>
        <p role="status">Decision source unavailable.</p>
      </section>
    );
  }

  async function readPageAction(page: unknown) {
    "use server";
    return readReviewFromAction(target, page);
  }

  async function decideAction(submission: unknown) {
    "use server";
    return decideFromAction(target, submission);
  }

  const key = [
    target.companyId,
    target.userId,
    target.workspaceScope,
    target.documentId,
    target.versionId,
    page,
    decisionId,
  ].join("/");
  return (
    <VaultTermReview
      key={key}
      initial={initial}
      initialPage={page}
      initialSource={source}
      readPageAction={readPageAction}
      decideAction={canDecide ? decideAction : undefined}
    />
  );
}
