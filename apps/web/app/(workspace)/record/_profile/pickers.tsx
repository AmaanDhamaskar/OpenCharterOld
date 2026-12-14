"use client";

import { Button } from "@opencharter/ui";
import { useRef, useState } from "react";
import { PagedSelect, type LoadChoices } from "../appointments/choices";
import type { Choice, Choices } from "../appointments/inputs";
import {
  agentKinds,
  agentPath,
  type AgentChoice,
  type AgentKind,
  type Reference,
  type VersionChoice,
} from "./inputs";

export type LoadAgents = (
  kind: AgentKind,
  cursor?: string,
) => Promise<Choices<AgentChoice> | null>;
export type LoadVersions = (
  documentId: string,
  cursor?: string,
) => Promise<Choices<VersionChoice> | null>;

function SelectedReference({
  label,
  text,
  href,
  configured,
  onClear,
}: {
  label: string;
  text?: string;
  href?: string;
  configured: boolean;
  onClear: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3">
      <p
        className="min-w-0 wrap-anywhere text-text-secondary"
        aria-live="polite"
      >
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent underline underline-offset-2"
          >
            <bdi>{text}</bdi> (opens in a new tab)
          </a>
        ) : configured ? (
          "Reference unavailable."
        ) : (
          "None selected."
        )}
      </p>
      {configured && (
        <Button variant="quiet" onClick={onClear}>
          Clear {label.toLowerCase()}
        </Button>
      )}
    </div>
  );
}

export function AgentPicker({
  value,
  load,
  onChange,
}: {
  value: Reference<AgentChoice>;
  load: LoadAgents;
  onChange: (agent: AgentChoice | null) => void;
}) {
  const { choice, configured } = value;
  const chooseRef = useRef<HTMLElement>(null);
  const [kind, setKind] = useState<AgentKind | "">("");
  return (
    <fieldset className="grid min-w-0 gap-2 border-t border-outline-subtle pt-2">
      <legend className="font-semibold">Registered agent</legend>
      <SelectedReference
        label="Registered agent"
        text={
          choice ? `${choice.label} · ${agentKinds[choice.kind]}` : undefined
        }
        href={choice ? agentPath(choice) : undefined}
        configured={configured}
        onClear={() => {
          chooseRef.current?.focus();
          onChange(null);
        }}
      />
      <details className="min-w-0">
        <summary ref={chooseRef} className="cursor-pointer py-2">
          Choose registered agent
        </summary>
        <div className="grid min-w-0 gap-2 border-s border-outline-subtle ps-3">
          <label className="grid gap-1">
            Registered agent type
            <select
              className="oc-field w-full min-w-0"
              value={kind}
              onChange={(event) => {
                const selected = event.target.value;
                setKind(
                  selected === "person" || selected === "organization"
                    ? selected
                    : "",
                );
              }}
            >
              <option value="">Choose directory section</option>
              <option value="person">People</option>
              <option value="organization">Organizations</option>
            </select>
          </label>
          {kind && (
            <PagedSelect
              key={kind}
              label={agentKinds[kind]}
              load={(cursor) => load(kind, cursor)}
              choice={choice?.kind === kind ? choice : null}
              onChoose={(entry) => {
                if (entry) onChange(entry);
              }}
            />
          )}
        </div>
      </details>
    </fieldset>
  );
}

export function VersionPicker({
  label,
  value,
  loadDocuments,
  loadVersions,
  onChange,
}: {
  label: "Charter" | "Bylaws";
  value: Reference<VersionChoice>;
  loadDocuments: LoadChoices<Choice>;
  loadVersions: LoadVersions;
  onChange: (version: VersionChoice | null) => void;
}) {
  const { choice, configured } = value;
  const chooseRef = useRef<HTMLElement>(null);
  const [document, setDocument] = useState<Choice | null>(null);
  return (
    <fieldset className="grid min-w-0 gap-2 border-t border-outline-subtle pt-2">
      <legend className="font-semibold">{label}</legend>
      <SelectedReference
        label={label}
        text={choice?.linkLabel}
        href={choice?.href}
        configured={configured}
        onClear={() => {
          chooseRef.current?.focus();
          onChange(null);
        }}
      />
      <details className="min-w-0">
        <summary ref={chooseRef} className="cursor-pointer py-2">
          Choose {label.toLowerCase()} version
        </summary>
        <div className="grid min-w-0 gap-2 border-s border-outline-subtle ps-3">
          <PagedSelect
            label={`${label} document`}
            wrapOptions
            load={loadDocuments}
            choice={document}
            onChoose={setDocument}
          />
          {document && (
            <PagedSelect
              key={document.id}
              label={`${label} version`}
              load={(cursor) => loadVersions(document.id, cursor)}
              choice={choice?.documentId === document.id ? choice : null}
              onChoose={(version) => {
                if (version) onChange(version);
              }}
            />
          )}
        </div>
      </details>
    </fieldset>
  );
}
