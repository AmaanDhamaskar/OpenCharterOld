"use client";

import { Button } from "@opencharter/ui";
import Link from "next/link";
import {
  startTransition,
  useActionState,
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
import {
  IssuanceConfirmation,
  IssuanceRecovery,
  storedSubmission,
  subscribeToStorage,
} from "./confirmation";
import {
  issuanceLabels,
  type EvidencePage,
  type IssuanceChoices,
  type IssuanceKind,
  type IssuancePreview,
  type RecoveryAction,
} from "./contract";
import { FinancingFields, IssuanceFields } from "./fields";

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

function EvidenceFields({
  evidenceAction,
}: {
  evidenceAction: EvidenceAction;
}) {
  const [selected, setSelected] = useState<EquityEvidenceChoices>({
    instrument: null,
    consent: null,
  });
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{
    page: number;
    catalog: EvidencePage | null;
  }>();

  useEffect(() => {
    let current = true;
    async function loadPage() {
      const catalog = await evidenceAction(page).catch(() => null);
      if (current) setResult({ page, catalog });
    }
    void loadPage();
    return () => {
      current = false;
    };
  }, [page, evidenceAction]);

  const catalog = result?.page === page ? result.catalog : null;
  return (
    <>
      <EquityEvidencePicker
        page={page}
        choices={catalog?.items ?? []}
        selected={selected}
        nextPage={catalog?.nextPage ?? null}
        loading={result?.page !== page}
        onPageChange={setPage}
        onSelectionChange={(kind, choice) =>
          setSelected((prior) => ({ ...prior, [kind]: choice }))
        }
      />
      {result?.page === page && !catalog && (
        <p role="alert">
          Evidence choices are unavailable. Reload to try again.
        </p>
      )}
      <input
        type="hidden"
        name="evidence"
        value={JSON.stringify({
          instrument: reference(selected.instrument),
          consent: reference(selected.consent),
        })}
      />
    </>
  );
}

function Editor({
  kind,
  choices,
  previewAction,
  evidenceAction,
  storageKey,
  onSubmission,
  children,
}: {
  kind: IssuanceKind;
  choices: IssuanceChoices;
  previewAction: PreviewAction;
  evidenceAction: EvidenceAction;
  storageKey: string;
  onSubmission: (submission: string) => void;
  children: ReactNode;
}) {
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
          const data = new FormData(event.currentTarget);
          startTransition(() => prepare(data));
        }}
      >
        <fieldset disabled={pending} className="grid min-w-0 gap-4">
          {children}
          {kind !== "financing" && (
            <>
              <IssuanceFields kind={kind} choices={choices} />
              <EvidenceFields evidenceAction={evidenceAction} />
            </>
          )}
          <FinancingFields kind={kind} choices={choices} />
          <Button
            ref={editButton}
            type="submit"
            variant="primary"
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
          storageKey={storageKey}
          onSubmission={onSubmission}
        />
      )}
    </>
  );
}

export function IssuanceForm({
  recoveryScope,
  kinds,
  choices,
  previewAction,
  evidenceAction,
  recoveryAction,
}: {
  recoveryScope: string;
  kinds: readonly IssuanceKind[];
  choices: IssuanceChoices;
  previewAction: PreviewAction;
  evidenceAction: EvidenceAction;
  recoveryAction: RecoveryAction;
}) {
  const [kind, setKind] = useState(kinds[0]);
  const [activeSubmission, setActiveSubmission] = useState<string>();
  const storageKey = `opencharter.equity.issuance:${recoveryScope}`;
  const saved = useSyncExternalStore(
    subscribeToStorage,
    () => storedSubmission(storageKey),
    () => undefined,
  );
  if (saved === undefined) return null;
  if (saved && saved !== activeSubmission) {
    return (
      <IssuanceRecovery
        key={saved}
        storageKey={storageKey}
        submissionId={saved}
        recoveryAction={recoveryAction}
      />
    );
  }
  if (!kind)
    return (
      <p>
        Add an issuer and a stakeholder in{" "}
        <Link href="/equity/setup" prefetch={false} className="underline">
          Equity setup
        </Link>{" "}
        to propose an issuance.
      </p>
    );

  return (
    <div className="grid min-w-0 max-w-2xl gap-5">
      <Editor
        key={kind}
        kind={kind}
        choices={choices}
        previewAction={previewAction}
        evidenceAction={evidenceAction}
        storageKey={storageKey}
        onSubmission={setActiveSubmission}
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
    </div>
  );
}
