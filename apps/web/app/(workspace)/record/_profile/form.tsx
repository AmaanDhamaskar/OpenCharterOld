"use client";

import { Button, DatePicker, Input } from "@opencharter/ui";
import Link from "next/link";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";
import { EvidencePicker, type LoadChoices } from "../appointments/choices";
import type { Choice, EvidenceChoice } from "../appointments/inputs";
import {
  editProfilePath,
  profilePath,
  type AgentChoice,
  type Reference,
  type SaveResult,
  type VersionChoice,
} from "./inputs";
import {
  AgentPicker,
  VersionPicker,
  type LoadAgents,
  type LoadVersions,
} from "./pickers";

type DisplayedProfile = {
  jurisdiction: string;
  formationDate: string;
  agent: Reference<AgentChoice>;
  charter: Reference<VersionChoice>;
  bylaws: Reference<VersionChoice>;
};

type Values = {
  jurisdiction: string;
  formationDate: string;
  agent?: AgentChoice | null;
  charter?: VersionChoice | null;
  bylaws?: VersionChoice | null;
  evidence: EvidenceChoice | null;
};

type Save = (form: FormData) => Promise<SaveResult>;

const notices = {
  invalid:
    "Enter a jurisdiction code such as US-DE and a valid formation date.",
  stale:
    "The company profile changed while you were editing. Reload it before saving.",
  denied: "You no longer have access to save the company profile.",
  agent: "Choose an available registered agent from the directory.",
  source: "Choose an available Record document version.",
  unavailable: "Could not save the company profile. Try again.",
  evidence_pending: "Change a profile fact and save to attach the evidence.",
  saved: "Company profile saved.",
};

function selection<T>(initial: Reference<T>, choice?: T | null): Reference<T> {
  return choice === undefined
    ? initial
    : { configured: choice !== null, choice };
}

function versionValue(choice?: VersionChoice | null) {
  return choice === undefined ? "keep" : (choice?.id ?? "");
}

export function ProfileForm({
  initial,
  saveAction,
  loadAgents,
  loadDocuments,
  loadVersions,
}: {
  initial: DisplayedProfile;
  saveAction: Save;
  loadAgents: LoadAgents;
  loadDocuments: LoadChoices<Choice>;
  loadVersions: LoadVersions;
}) {
  const jurisdiction = useRef<HTMLInputElement>(null);
  useEffect(() => jurisdiction.current?.focus(), []);
  const [draft, setDraft] = useState<{
    initial: DisplayedProfile;
    values: Values;
    save: Save;
  } | null>(null);
  const displayed = draft?.initial ?? initial;
  const values = draft?.values ?? {
    jurisdiction: initial.jurisdiction,
    formationDate: initial.formationDate,
    evidence: null,
  };
  const save = draft?.save ?? saveAction;
  function change(fields: Partial<Values>) {
    // Keep the draft and the server action for its exact revision together.
    setDraft({ initial: displayed, values: { ...values, ...fields }, save });
  }

  const [result, submit, pending] = useActionState<
    SaveResult | "idle",
    FormData
  >(async (_, form) => {
    const saved = await save(form).catch((): SaveResult => "unavailable");
    if (saved === "saved") setDraft(null);
    return saved;
  }, "idle");
  const locked = pending || result === "stale" || result === "denied";
  const status = pending
    ? "Saving…"
    : result === "idle" || (result === "saved" && draft)
      ? ""
      : notices[result];
  const agentValue =
    values.agent === undefined
      ? "keep"
      : values.agent
        ? `${values.agent.kind}~${values.agent.id}`
        : "";

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    const form = new FormData(event.currentTarget);
    // Keep the controlled pickers from receiving an automatic form reset.
    startTransition(() => submit(form));
  }

  return (
    <form
      method="post"
      onSubmit={handleSubmit}
      aria-label="Company profile"
      className="grid max-w-xl gap-3"
    >
      <fieldset disabled={locked} className="grid min-w-0 gap-4">
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 gap-1">
            <label htmlFor="profile-jurisdiction">Jurisdiction</label>
            <Input
              id="profile-jurisdiction"
              ref={jurisdiction}
              name="jurisdiction"
              aria-describedby="jurisdiction-hint"
              autoCapitalize="characters"
              spellCheck={false}
              required
              maxLength={6}
              value={values.jurisdiction}
              onChange={(event) => change({ jurisdiction: event.target.value })}
            />
            <span id="jurisdiction-hint" className="text-text-secondary">
              Use a code such as US-DE.
            </span>
          </div>
          <label className="grid min-w-0 content-start gap-1">
            Formation date
            <DatePicker
              name="formation_date"
              required
              min="0001-01-01"
              max="9999-12-31"
              className="w-full min-w-0"
              value={values.formationDate}
              onChange={(event) =>
                change({ formationDate: event.target.value })
              }
            />
          </label>
        </div>
        <AgentPicker
          value={selection(displayed.agent, values.agent)}
          load={loadAgents}
          onChange={(agent) => change({ agent })}
        />
        <VersionPicker
          label="Charter"
          value={selection(displayed.charter, values.charter)}
          loadDocuments={loadDocuments}
          loadVersions={loadVersions}
          onChange={(charter) => change({ charter })}
        />
        <VersionPicker
          label="Bylaws"
          value={selection(displayed.bylaws, values.bylaws)}
          loadDocuments={loadDocuments}
          loadVersions={loadVersions}
          onChange={(bylaws) => change({ bylaws })}
        />
        <EvidencePicker
          choice={values.evidence}
          loadDocuments={loadDocuments}
          loadVersions={loadVersions}
          onChoose={(evidence) => change({ evidence })}
        />
        <input type="hidden" name="registered_agent" value={agentValue} />
        <input
          type="hidden"
          name="charter_document_version_id"
          value={versionValue(values.charter)}
        />
        <input
          type="hidden"
          name="bylaws_document_version_id"
          value={versionValue(values.bylaws)}
        />
        <input
          type="hidden"
          name="evidence"
          value={values.evidence?.id ?? ""}
        />
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={locked}>
          Save company profile
        </Button>
        <Link href={profilePath} className="oc-button" data-variant="quiet">
          Back to company record
        </Link>
      </div>
      <p role="status" id="profile-save-status" className="text-text-secondary">
        {status}
      </p>
      {result === "stale" && (
        <a href={editProfilePath} className="oc-button w-fit">
          Reload company profile
        </a>
      )}
    </form>
  );
}
