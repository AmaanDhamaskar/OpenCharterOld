"use client";

import { Button, Dialog } from "@opencharter/ui";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  AssistantSource,
  LoadAssistantSource,
} from "../../../lib/agent/source/types";
import { visibleIdentifier } from "../../../lib/equity/visible-identifier";
import type { OpenCitation } from "../results/result-types";
import styles from "./source.module.css";

type Props = {
  contextKey: string;
  loadSource: LoadAssistantSource;
  children: ReactNode;
};

const CitationContext = createContext<OpenCitation | undefined>(undefined);

export function useOpenAssistantCitation() {
  return useContext(CitationContext);
}

type View =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "ready"; source: AssistantSource };

type SourceState = { contextKey: string; view: View | null };

type ActiveRead = {
  contextKey: string;
  controller: AbortController;
  trigger: HTMLElement | null;
};

export function AssistantSourceViewer({
  contextKey,
  children,
  loadSource,
}: Props) {
  const [state, setState] = useState<SourceState>({
    contextKey,
    view: null,
  });
  const active = useRef<ActiveRead | null>(null);
  const focus = useRef<Pick<ActiveRead, "contextKey" | "trigger"> | null>(null);

  if (state.contextKey !== contextKey) setState({ contextKey, view: null });
  const view = state.contextKey === contextKey ? state.view : null;

  useEffect(
    () => () => {
      const read = active.current;
      if (read?.contextKey === contextKey) {
        read.controller.abort();
        active.current = null;
      }
      if (focus.current?.contextKey === contextKey) focus.current = null;
    },
    [contextKey],
  );

  const openCitation: OpenCitation = async (locator) => {
    active.current?.controller.abort();
    const controller = new AbortController();
    active.current = {
      contextKey,
      controller,
      trigger:
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null,
    };
    focus.current = null;
    setState({ contextKey, view: { status: "loading" } });
    try {
      const source = await loadSource(locator, controller.signal);
      if (!controller.signal.aborted) {
        setState({
          contextKey,
          view: source
            ? { status: "ready", source }
            : { status: "unavailable" },
        });
      }
    } catch {
      if (!controller.signal.aborted) {
        setState({ contextKey, view: { status: "unavailable" } });
      }
    }
  };

  function close() {
    const read = active.current;
    if (read?.contextKey !== contextKey) return;
    read.controller.abort();
    active.current = null;
    focus.current = { contextKey, trigger: read.trigger };
    setState({ contextKey, view: null });
  }

  return (
    <CitationContext.Provider value={openCitation}>
      {children}
      <Dialog
        key={contextKey}
        open={view !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const previous = focus.current;
          if (previous?.contextKey === contextKey) {
            if (previous.trigger?.isConnected) previous.trigger.focus();
            focus.current = null;
          }
        }}
        title="Assistant source"
        description="Inspect the cited record."
      >
        <div className={styles.content}>
          {view?.status === "loading" && <p role="status">Loading source…</p>}
          {view?.status === "unavailable" && (
            <p role="status">This source is unavailable.</p>
          )}
          {view?.status === "ready" && <SourceRecord source={view.source} />}
          <Button onClick={close}>Back to assistant</Button>
        </div>
      </Dialog>
    </CitationContext.Provider>
  );
}

function SourceRecord({ source }: { source: AssistantSource }) {
  switch (source.kind) {
    case "ledger_line":
      return (
        <>
          <h3>Ledger posting</h3>
          <dl className={styles.details}>
            <dt>OCF identifier</dt>
            <dd>
              <bdi>{visibleIdentifier(source.ocfId)}</bdi>
            </dd>
            <dt>Object type</dt>
            <dd>{source.objectType}</dd>
            <dt>Snapshot revision</dt>
            <dd>{source.revision}</dd>
            <dt>As of</dt>
            <dd>
              <time dateTime={source.asOf}>{source.asOf}</time>
            </dd>
            <dt>Posting revision and line</dt>
            <dd>
              Revision {source.postedRevision}, line {source.position}
            </dd>
            <dt>Posting ID</dt>
            <dd>{source.rowId}</dd>
          </dl>
          <pre className={styles.text} aria-label="Posted OCF record">
            {source.payload}
          </pre>
        </>
      );
    case "obligation":
      return (
        <>
          <h3>
            <bdi>{source.title}</bdi>
          </h3>
          <dl className={styles.details}>
            <dt>Obligation</dt>
            <dd>{source.obligationId}</dd>
            <dt>Revision</dt>
            <dd>{source.revision}</dd>
            <dt>Status</dt>
            <dd>{source.status === "open" ? "Open" : "Completed"}</dd>
            <dt>Due on</dt>
            <dd>
              <time dateTime={source.dueOn}>{source.dueOn}</time>
            </dd>
            <dt>Rule reference</dt>
            <dd>
              <bdi>{source.ruleReference}</bdi>
            </dd>
          </dl>
        </>
      );
    case "document_version":
    case "document_span":
      return (
        <>
          <h3>
            <bdi>{source.title}</bdi>
          </h3>
          <dl className={styles.details}>
            <dt>Document version {source.versionNumber}</dt>
            <dd>{source.versionId}</dd>
            {source.kind === "document_span" && (
              <>
                <dt>Page {source.page}</dt>
                <dd>
                  UTF-16 offsets {source.start}–{source.end}
                </dd>
              </>
            )}
          </dl>
          {source.kind === "document_span" ? (
            <blockquote className={styles.text} dir="auto">
              <mark>{source.quote}</mark>
            </blockquote>
          ) : (
            <a href={source.href} className="oc-button">
              Open Vault version
            </a>
          )}
        </>
      );
  }
}
