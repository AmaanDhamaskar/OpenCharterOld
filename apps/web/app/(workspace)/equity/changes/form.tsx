"use client";

import { Button } from "@opencharter/ui";
import {
  startTransition,
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { EquityEvidencePicker } from "../../../../components/equity/evidence-picker";
import type {
  EquityEvidenceChoices,
  EquityEvidenceReference,
} from "../../../../lib/equity/evidence-picker-contract";
import { ChangeConfirmation, ChangeRecovery } from "./confirmation";
import {
  changeLabels,
  eventFields,
  type EvidencePage,
  type EvidenceAction,
  type ChangeChoices,
  type ChangeKind,
  type ChangePreview,
  type RecoveryAction,
} from "./contract";
import {
  stockChoiceKey,
  type StockChoice,
} from "../../../../lib/equity/successor-fields/contract";
import { ChangeReference, EventFields } from "./fields";
import {
  parseRecovery,
  storedRecovery,
  subscribeToStorage,
  writeRecovery,
  type RecoveryReferences,
} from "../issuance/recovery-storage";

type PreviewAction = (data: FormData) => Promise<ChangePreview>;

function reference(choice: EquityEvidenceReference | null) {
  if (!choice) return null;
  const { documentId, versionId, page } = choice;
  return { documentId, versionId, page };
}

function useEvidenceCatalog(enabled: boolean, evidenceAction: EvidenceAction) {
  const [request, setRequest] = useState({ page: 0 });
  const [result, setResult] = useState<{
    request: typeof request;
    catalog: EvidencePage | null;
  }>();

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    async function loadPage() {
      const catalog = await evidenceAction(request.page).catch(() => null);
      if (current) setResult({ request, catalog });
    }
    void loadPage();
    return () => {
      current = false;
    };
  }, [enabled, evidenceAction, request]);

  return {
    page: request.page,
    catalog: result?.request === request ? result.catalog : undefined,
    requestPage: (page: number) => setRequest({ page }),
  };
}

function EvidenceFields({
  page,
  catalog,
  requestPage,
  name,
}: ReturnType<typeof useEvidenceCatalog> & { name: string }) {
  const [selected, setSelected] = useState<EquityEvidenceChoices>({
    instrument: null,
    consent: null,
  });
  const loading = catalog === undefined;
  return (
    <>
      <fieldset disabled={!catalog} className="min-w-0">
        <EquityEvidencePicker
          page={page}
          choices={catalog?.items ?? []}
          selected={selected}
          nextPage={catalog?.nextPage ?? null}
          loading={loading}
          onPageChange={requestPage}
          onSelectionChange={(kind, choice) =>
            setSelected((prior) => ({ ...prior, [kind]: choice }))
          }
        />
      </fieldset>
      <input
        type="hidden"
        name={name}
        disabled={!catalog}
        value={JSON.stringify({
          instrument: reference(selected.instrument),
          consent: reference(selected.consent),
        })}
      />
    </>
  );
}

function DraftEvidence({
  catalog,
  includeSuccessors,
  issuances,
}: {
  catalog: ReturnType<typeof useEvidenceCatalog>;
  includeSuccessors: boolean;
  issuances: readonly StockChoice[];
}) {
  const [entries, setEntries] = useState(0);
  return (
    <section aria-label="Draft evidence" className="grid gap-3">
      {catalog.catalog === undefined && (
        <p role="status">Loading evidence choices…</p>
      )}
      {catalog.catalog === null && (
        <div className="grid gap-2">
          <p role="alert">Evidence choices are unavailable.</p>
          <Button
            type="button"
            variant="quiet"
            className="w-fit"
            onClick={() => catalog.requestPage(catalog.page)}
          >
            Retry loading evidence
          </Button>
        </div>
      )}
      <fieldset className="grid min-w-0 gap-2">
        <legend>Change evidence</legend>
        <EvidenceFields {...catalog} name="evidence" />
      </fieldset>
      {includeSuccessors && (
        <>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="successor_evidence" />
            Apply change evidence to resulting and retained issuances
          </label>
          {Array.from({ length: entries }, (_, index) => (
            <fieldset className="grid min-w-0 gap-2" key={index}>
              <legend>Issuance evidence {index + 1}</legend>
              <ChangeReference
                label="Related issuance object ID"
                name={"issuance." + index}
                choices={issuances}
              />
              <EvidenceFields {...catalog} name={"evidence." + index} />
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="quiet"
              disabled={entries >= issuances.length}
              onClick={() => setEntries(entries + 1)}
            >
              Add issuance evidence
            </Button>
            {entries > 0 && (
              <Button
                type="button"
                variant="quiet"
                onClick={() => setEntries(entries - 1)}
              >
                Remove last issuance evidence
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

type RecoveryCallbacks = {
  onSave: (submissionId: string) => boolean;
  onClear: (submissionId: string) => boolean;
  startSeparateDraft: (submissionId: string) => boolean;
};

function Editor({
  choices,
  previewAction,
  evidenceAction,
  ...recovery
}: {
  choices: ChangeChoices;
  previewAction: PreviewAction;
  evidenceAction: EvidenceAction;
} & RecoveryCallbacks) {
  const kinds = (Object.keys(changeLabels) as ChangeKind[]).filter((kind) =>
    choices.sources.some(({ operations }) => operations[kind]),
  );
  const [kind, setKind] = useState<ChangeKind | undefined>(kinds[0]);
  const [sourceKey, setSourceKey] = useState("");
  const sources = choices.sources.filter(
    ({ operations }) => kind && operations[kind],
  );
  const source = sources.find(
    ({ objectId }) => stockChoiceKey(objectId) === sourceKey,
  );
  const evidence = useEvidenceCatalog(kinds.length > 0, evidenceAction);
  const fields = source && kind ? eventFields(kind, source) : null;
  const canPreview = !!source && !!evidence.catalog;
  const [showPreview, setShowPreview] = useState(false);
  const issue = useRef<HTMLParagraphElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);

  async function preparePreview(
    _: ChangePreview | null,
    data: FormData,
  ): Promise<ChangePreview> {
    try {
      const result = await previewAction(data);
      setShowPreview("confirmAction" in result);
      return result;
    } catch {
      return { message: "Check the change fields and try again." };
    }
  }

  const [preview, prepare, pending] = useActionState(preparePreview, null);
  useEffect(() => {
    if (!preview || showPreview) return;
    (issue.current ?? editButton.current)?.focus();
  }, [preview, showPreview]);

  if (!kind) return <p>No eligible securities or plans have been recorded.</p>;

  function renderEvidence(issuances: readonly StockChoice[]) {
    return (
      <DraftEvidence
        catalog={evidence}
        includeSuccessors={Boolean(fields?.results || fields?.balance)}
        issuances={issuances}
      />
    );
  }

  return (
    <>
      <form
        action={prepare}
        hidden={showPreview}
        aria-label="Equity change"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canPreview || pending) return;
          const data = new FormData(event.currentTarget);
          startTransition(() => prepare(data));
        }}
      >
        <fieldset disabled={pending} className="grid min-w-0 gap-4">
          <label className="grid gap-1">
            Change type
            <select
              name="kind"
              className="oc-field w-full min-w-0"
              value={kind}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setKind(kinds.find((item) => item === value));
                setSourceKey("");
              }}
            >
              {kinds.map((item) => (
                <option key={item} value={item}>
                  {changeLabels[item]}
                </option>
              ))}
            </select>
          </label>
          <ChangeReference
            label={kind === "reserve" ? "Source plan" : "Source security"}
            name="source"
            choices={sources}
            selected={sourceKey}
            onChange={setSourceKey}
          />
          {source ? (
            <EventFields
              key={kind + ":" + sourceKey}
              kind={kind}
              source={source}
              stock={choices.stock}
              renderEvidence={renderEvidence}
            />
          ) : (
            renderEvidence([])
          )}
          <Button
            ref={editButton}
            type="submit"
            variant="primary"
            disabled={!canPreview}
            className="w-fit"
          >
            Preview proposal
          </Button>
        </fieldset>
        {pending && <p role="status">Validating the proposal…</p>}
        {preview && "message" in preview && (
          <p ref={issue} role="alert" tabIndex={-1}>
            {preview.message}
          </p>
        )}
      </form>
      {showPreview && preview && "confirmAction" in preview && (
        <ChangeConfirmation
          preview={preview}
          edit={() => setShowPreview(false)}
          {...recovery}
        />
      )}
    </>
  );
}

type ChangesFormProps = {
  recoveryScope: string;
  choices: ChangeChoices;
  previewAction: PreviewAction;
  evidenceAction: EvidenceAction;
  recoveryAction: RecoveryAction;
};

export function ChangesForm({ recoveryScope, ...props }: ChangesFormProps) {
  const storageKey = `opencharter.equity.changes:${recoveryScope}`;
  const saved = useSyncExternalStore(
    subscribeToStorage,
    () => storedRecovery(storageKey),
    () => undefined,
  );
  if (saved === undefined) return null;
  return (
    <ChangesEditor
      key={storageKey}
      {...props}
      storageKey={storageKey}
      initialRecovery={parseRecovery(saved)}
    />
  );
}

function ChangesEditor({
  initialRecovery,
  storageKey,
  choices,
  previewAction,
  evidenceAction,
  recoveryAction,
}: Omit<ChangesFormProps, "recoveryScope"> & {
  initialRecovery: RecoveryReferences;
  storageKey: string;
}) {
  const [recovery, setRecovery] = useState(initialRecovery);
  const [editing, setEditing] = useState(!initialRecovery.active);
  const [draft, setDraft] = useState(0);

  const updateRecovery = useCallback(
    (update: (current: RecoveryReferences) => RecoveryReferences | null) => {
      try {
        const next = update(parseRecovery(sessionStorage.getItem(storageKey)));
        if (!next) return false;
        writeRecovery(storageKey, next);
        setRecovery(next);
        return true;
      } catch {
        return false;
      }
    },
    [storageKey],
  );

  function onSave(submissionId: string) {
    return updateRecovery((current) =>
      current.active && current.active !== submissionId
        ? null
        : { ...current, active: submissionId },
    );
  }

  const onClear = useCallback(
    (submissionId: string) =>
      updateRecovery(({ active, previous }) => ({
        active: active === submissionId ? null : active,
        previous: previous.filter((id) => id !== submissionId),
      })),
    [updateRecovery],
  );

  function startSeparateDraft(submissionId: string) {
    if (
      !updateRecovery(({ active, previous }) =>
        active === submissionId
          ? { active: null, previous: [...previous, submissionId] }
          : null,
      )
    )
      return false;
    setDraft((prior) => prior + 1);
    setEditing(true);
    return true;
  }

  return (
    <div className="grid min-w-0 max-w-2xl gap-5">
      {!editing && recovery.active && (
        <ChangeRecovery
          key={recovery.active}
          submissionId={recovery.active}
          recoveryAction={recoveryAction}
          onClear={onClear}
          startSeparateDraft={startSeparateDraft}
        />
      )}
      {editing && (
        <Editor
          key={draft}
          choices={choices}
          previewAction={previewAction}
          evidenceAction={evidenceAction}
          onSave={onSave}
          onClear={onClear}
          startSeparateDraft={startSeparateDraft}
        />
      )}
      {recovery.previous.map((id) => (
        <ChangeRecovery
          key={id}
          submissionId={id}
          recoveryAction={recoveryAction}
          onClear={onClear}
        />
      ))}
    </div>
  );
}
