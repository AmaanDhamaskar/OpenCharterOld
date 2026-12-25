"use client";

import { Button, EmptyState } from "@opencharter/ui";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { UtcTime } from "../../../components/agent/results/presentation";
import type { listAgentApprovals } from "../../../lib/agent/approvals";
import type { ApprovalCursor, OpenApproval } from "./approval-actions";
import { ApprovalReview } from "./approval-review";

type Queue = Awaited<ReturnType<typeof listAgentApprovals>>;
type Props = {
  loadAction: (before?: ApprovalCursor) => Promise<Queue>;
  reviewAction: (actionId: string) => Promise<OpenApproval | null>;
};

const unavailable = { status: "unavailable" } as const;

export function ApprovalInbox(props: Props) {
  const [history, setHistory] = useState(0);
  useEffect(() => {
    function forget() {
      flushSync(() => setHistory((entry) => entry + 1));
    }

    window.addEventListener("pagehide", forget);
    window.addEventListener("popstate", forget);
    return () => {
      window.removeEventListener("pagehide", forget);
      window.removeEventListener("popstate", forget);
    };
  }, []);

  return <ApprovalQueue key={history} {...props} />;
}

function ApprovalQueue({ loadAction, reviewAction }: Props) {
  const [page, setPage] = useState<{ queue: Queue; before?: ApprovalCursor }>();
  const queue = page?.queue;
  const [review, setReview] = useState<OpenApproval>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const focusQueue = useRef(false);

  useEffect(() => {
    let current = true;
    void loadAction()
      .catch(() => unavailable)
      .then((result) => {
        if (current) setPage({ queue: result });
      });
    return () => {
      current = false;
    };
  }, [loadAction]);

  useEffect(() => {
    if (!review && focusQueue.current) {
      heading.current?.focus();
      focusQueue.current = false;
    }
  }, [review]);

  async function load(before?: ApprovalCursor) {
    setBusy(true);
    setMessage("");
    if (review) focusQueue.current = true;
    else heading.current?.focus();
    setReview(undefined);
    setPage(undefined);
    const result = await loadAction(before).catch(() => unavailable);
    setPage({ queue: result, before });
    setBusy(false);
  }

  async function open(actionId: string) {
    setBusy(true);
    setMessage("");
    const result = await reviewAction(actionId).catch(() => null);
    if (result) setReview(result);
    else {
      if (review) focusQueue.current = true;
      else heading.current?.focus();
      setReview(undefined);
      setMessage(
        "The proposal is unavailable or has changed. Refresh approvals.",
      );
    }
    setBusy(false);
  }

  return (
    <section className="grid min-w-0 gap-4">
      <h2
        ref={heading}
        tabIndex={-1}
        hidden={!!review}
        className="text-xl font-semibold"
      >
        Pending approvals
      </h2>
      <p role="status" className={message || busy || !queue ? "" : "sr-only"}>
        {busy || !queue ? "Checking approvals…" : message}
      </p>
      {review ? (
        <ApprovalReview
          key={review.reviewId}
          review={review}
          opening={busy}
          onBack={() => void load()}
          onReplacement={(actionId) => void open(actionId)}
        />
      ) : (
        <>
          {queue?.status === "unavailable" && (
            <p role="alert">Approvals are unavailable. Check your access.</p>
          )}
          {queue?.status === "ok" &&
            (queue.actions.length ? (
              <ul className="divide-y divide-outline-subtle border-y border-outline-subtle">
                {queue.actions.map((action) => (
                  <li
                    key={action.action_id}
                    className="grid gap-2 py-3 wrap-anywhere"
                  >
                    <h3 className="font-semibold">Close an obligation</h3>
                    <p>Obligation {action.obligation_id}</p>
                    <p>
                      Proposal {action.action_id} ·{" "}
                      <UtcTime timestamp={action.proposed_at} />
                    </p>
                    <Button
                      className="w-fit"
                      disabled={busy}
                      onClick={() => void open(action.action_id)}
                    >
                      Review proposal
                      <span className="sr-only"> {action.action_id}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                title={
                  page?.before
                    ? "No older pending approvals"
                    : "No pending approvals"
                }
                description={
                  page?.before
                    ? "Refresh approvals to return to the newest proposals."
                    : "Eligible proposals awaiting review will appear here."
                }
              />
            ))}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !queue} onClick={() => void load()}>
              Refresh approvals
            </Button>
            {queue?.status === "ok" && queue.next && (
              <Button
                disabled={busy}
                onClick={() => void load(queue.next ?? undefined)}
              >
                Older proposals
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
