import type { ComponentProps } from "react";
import {
  decideFromAction,
  readReviewFromAction,
} from "../../../lib/vault/term-review-actions";
import { verifiedDecisionSource } from "../../../lib/vault/term-review-presentation";
import {
  readVaultTermReview,
  type VaultTermReviewTarget,
} from "../../../lib/vault/term-review";
import { VaultVersion } from "./vault-document";
import { VaultTermReview } from "./vault-term-review";

export async function VaultVersionReview({
  result,
  target,
  canWrite,
  page,
  decisionId,
}: {
  result: ComponentProps<typeof VaultVersion>["result"];
  target: VaultTermReviewTarget;
  canWrite: boolean;
  page: number;
  decisionId?: string;
}) {
  const scope = target.workspaceScope;
  if (result.document.privileged) {
    return (
      <>
        <VaultVersion scope={scope} result={result} />
        <section className="mt-6" aria-labelledby="document-review-title">
          <h2 id="document-review-title" className="text-xl font-semibold">
            Document review
          </h2>
          <p className="text-text-secondary">
            Extracted review is unavailable for privileged documents.
          </p>
        </section>
      </>
    );
  }

  const initial = await readVaultTermReview(target, page);
  const version = (
    <VaultVersion
      scope={scope}
      result={result}
      isCurrent={initial.ok ? initial.review.isCurrent : undefined}
    />
  );
  const source =
    decisionId && initial.ok
      ? verifiedDecisionSource(initial.review, decisionId)
      : null;
  if (decisionId && !source) {
    return (
      <>
        {version}
        <section className="mt-6" aria-labelledby="document-review-title">
          <h2 id="document-review-title" className="text-xl font-semibold">
            Document review
          </h2>
          <p role="status">Decision source unavailable.</p>
        </section>
      </>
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
      version={version}
      initial={initial}
      initialPage={page}
      initialSource={source}
      readPageAction={readPageAction}
      decideAction={canWrite ? decideAction : undefined}
    />
  );
}
