"use client";

import type { WorkspaceScope } from "@opencharter/core";
import { Button, Dialog } from "@opencharter/ui";
import { useRef, type RefObject } from "react";
import type { AssistantSubmission } from "./submission.ts";
import styles from "./panel.module.css";

export type ClosureReview = {
  submission: {
    workspace: WorkspaceScope;
    command: Extract<
      AssistantSubmission["command"],
      { task: "compliance_close" }
    >;
  };
  obligationLabel: string;
  evidenceLabel: string;
};

export function ClosureConfirmation({
  review,
  returnFocus,
  onCancel,
  onSubmit,
}: {
  review: ClosureReview | undefined;
  returnFocus: RefObject<HTMLButtonElement | null>;
  onCancel: () => void;
  onSubmit: (submission: ClosureReview["submission"]) => void;
}) {
  const confirmCancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={!!review}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title="Confirm closure proposal"
      description="The proposed effect is to close this obligation and record the selected document version as evidence. An authorized administrator reviews the proposal separately."
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        confirmCancelRef.current?.focus();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus.current?.focus();
      }}
    >
      {review && (
        <>
          <dl className={styles.selection}>
            <div>
              <dt>Obligation</dt>
              <dd>
                <bdi>{review.obligationLabel}</bdi>
              </dd>
              <dd>
                Obligation ID{" "}
                <bdi className="font-mono">
                  {review.submission.command.obligationId}
                </bdi>
              </dd>
              <dd>
                Obligation revision{" "}
                {review.submission.command.obligationRevision}
              </dd>
            </div>
            <div>
              <dt>Evidence</dt>
              <dd>
                <bdi>{review.evidenceLabel}</bdi>
              </dd>
              <dd>
                Evidence document ID{" "}
                <bdi className="font-mono">
                  {review.submission.command.evidence.document_id}
                </bdi>
              </dd>
              <dd>
                Evidence version ID{" "}
                <bdi className="font-mono">
                  {review.submission.command.evidence.document_version_id}
                </bdi>
              </dd>
            </div>
          </dl>
          <div className={styles.actions}>
            <Button ref={confirmCancelRef} onClick={onCancel}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => onSubmit(review.submission)}
            >
              Submit proposal
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
