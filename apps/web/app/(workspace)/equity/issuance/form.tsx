"use client";

import { Button } from "@opencharter/ui";
import Link from "next/link";
import {
  startTransition,
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { EquityEvidencePicker } from "../../../../components/equity/evidence-picker";
import type {
  EquityEvidenceChoices,
  EquityEvidenceReference,
} from "../../../../lib/equity/evidence-picker-contract";
import { IssuanceConfirmation, IssuanceRecovery } from "./confirmation";
import {
  issuanceLabels,
  type EvidencePage,
  type IssuanceChoices,
  type IssuanceKind,
  type IssuancePreview,
  type RecoveryAction,
} from "./contract";
import { FinancingFields, IssuanceFields } from "./fields";
import {
  parseRecovery,
  storedRecovery,
  subscribeToStorage,
  writeRecovery,
  type RecoveryReferences,
} from "./recovery-storage";

type PreviewAction = (
  kind: IssuanceKind,
  data: FormData,
) => Promise<IssuancePreview>;
type EvidenceAction = (page: number) => Promise<EvidencePage | null>;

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
}: ReturnType<typeof useEvidenceCatalog>) {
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
      {loading && <p role="status">Loading evidence choices…</p>}
      {catalog === null && (
        <div className="grid gap-2">
          <p role="alert">Evidence choices are unavailable.</p>
          <Button
            type="button"
            variant="quiet"
            className="w-fit"
            onClick={() => requestPage(page)}
          >
            Retry loading evidence
          </Button>
        </div>
      )}
      <input
        type="hidden"
        name="evidence"
        disabled={!catalog}
        value={JSON.stringify({
          instrument: reference(selected.instrument),
          consent: reference(selected.consent),
        })}
      />
    </>
  );
}

type RecoveryCallbacks = {
  onSave: (submissionId: string) => boolean;
  onClear: (submissionId: string) => boolean;
  startSeparateDraft: (submissionId: string) => boolean;
};

function Editor({
  kind,
  choices,
  previewAction,
  evidenceAction,
  children,
  ...recovery
}: {
  kind: IssuanceKind;
  choices: IssuanceChoices;
  previewAction: PreviewAction;
  evidenceAction: EvidenceAction;
  children: ReactNode;
} & RecoveryCallbacks) {
  const evidence = useEvidenceCatalog(kind !== "financing", evidenceAction);
  const canPreview = kind === "financing" || !!evidence.catalog;
  const [showPreview, setShowPreview] = useState(false);
  const issue = useRef<HTMLParagraphElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);

  async function preparePreview(
    _: IssuancePreview | null,
    data: FormData,
  ): Promise<IssuancePreview> {
    try {
      const result = await previewAction(kind, data);
      setShowPreview("confirmAction" in result);
      return result;
    } catch {
      return { message: "Check the issuance fields and try again." };
    }
  }

  const [preview, prepare, pending] = useActionState(preparePreview, null);
  useEffect(() => {
    if (!preview || showPreview) return;
    (issue.current ?? editButton.current)?.focus();
  }, [preview, showPreview]);

  return (
    <>
      <form
        action={prepare}
        hidden={showPreview}
        aria-label={issuanceLabels[kind]}
        onSubmit={(event) => {
          event.preventDefault();
          if (!canPreview || pending) return;
          const data = new FormData(event.currentTarget);
          startTransition(() => prepare(data));
        }}
      >
        <fieldset disabled={pending} className="grid min-w-0 gap-4">
          {children}
          {kind !== "financing" && (
            <>
              <IssuanceFields kind={kind} choices={choices} />
              <EvidenceFields {...evidence} />
            </>
          )}
          <FinancingFields kind={kind} choices={choices} />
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
        <IssuanceConfirmation
          preview={preview}
          edit={() => setShowPreview(false)}
          {...recovery}
        />
      )}
    </>
  );
}

type IssuanceFormProps = {
  recoveryScope: string;
  kinds: readonly IssuanceKind[];
  choices: IssuanceChoices;
  previewAction: PreviewAction;
  evidenceAction: EvidenceAction;
  recoveryAction: RecoveryAction;
};

export function IssuanceForm({ recoveryScope, ...props }: IssuanceFormProps) {
  const storageKey = `opencharter.equity.issuance:${recoveryScope}`;
  const saved = useSyncExternalStore(
    subscribeToStorage,
    () => storedRecovery(storageKey),
    () => undefined,
  );
  if (saved === undefined) return null;
  return (
    <IssuanceEditor
      key={storageKey}
      {...props}
      storageKey={storageKey}
      initialRecovery={parseRecovery(saved)}
    />
  );
}

function IssuanceEditor({
  initialRecovery,
  storageKey,
  kinds,
  choices,
  previewAction,
  evidenceAction,
  recoveryAction,
}: Omit<IssuanceFormProps, "recoveryScope"> & {
  initialRecovery: RecoveryReferences;
  storageKey: string;
}) {
  const [recovery, setRecovery] = useState(initialRecovery);
  const [editing, setEditing] = useState(!initialRecovery.active);
  const [kind, setKind] = useState(kinds[0]);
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
    setKind(kinds[0]);
    setDraft((prior) => prior + 1);
    setEditing(true);
    return true;
  }

  return (
    <div className="grid min-w-0 max-w-2xl gap-5">
      {!editing && recovery.active && (
        <IssuanceRecovery
          key={recovery.active}
          submissionId={recovery.active}
          recoveryAction={recoveryAction}
          onClear={onClear}
          startSeparateDraft={startSeparateDraft}
        />
      )}
      {editing && kind && (
        <Editor
          key={`${draft}:${kind}`}
          kind={kind}
          choices={choices}
          previewAction={previewAction}
          evidenceAction={evidenceAction}
          onSave={onSave}
          onClear={onClear}
          startSeparateDraft={startSeparateDraft}
        >
          <label className="grid gap-1">
            Proposal type
            <select
              className="oc-field w-full min-w-0"
              value={kind}
              onChange={(event) => {
                const value = event.currentTarget.value;
                const selected = kinds.find((choice) => choice === value);
                if (selected) setKind(selected);
              }}
            >
              {kinds.map((choice) => (
                <option key={choice} value={choice}>
                  {issuanceLabels[choice]}
                </option>
              ))}
            </select>
          </label>
        </Editor>
      )}
      {editing && !kind && (
        <p>
          Add an issuer and a stakeholder in{" "}
          <Link href="/equity/setup" prefetch={false} className="underline">
            Equity setup
          </Link>{" "}
          to propose an issuance.
        </p>
      )}
      {recovery.previous.map((id) => (
        <IssuanceRecovery
          key={id}
          submissionId={id}
          recoveryAction={recoveryAction}
          onClear={onClear}
        />
      ))}
    </div>
  );
}
