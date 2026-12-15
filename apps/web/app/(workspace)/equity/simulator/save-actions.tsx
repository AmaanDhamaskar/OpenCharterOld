import "server-only";

import Link from "next/link";
import {
  commitSavedScenario,
  createSavedScenarioIntent,
  readSaveCandidates,
  recoverSavedScenario,
  savedScenariosPath,
} from "../../../../lib/equity/saved-scenarios";
import { SaveScenarioForm, type SaveFormOutcome } from "./save-form";

type Draft = Parameters<typeof createSavedScenarioIntent>[0];
type Intent = NonNullable<ReturnType<typeof createSavedScenarioIntent>>;

const saveMessages = {
  unconfirmed: "Confirm the named private copy before saving.",
  invalid: "The save request was invalid.",
  unauthenticated: "Sign in again to save a private scenario.",
  forbidden: "Your current access does not allow this save.",
  stale_revision:
    "The approved ledger changed. Open and confirm a current starting point to save a new scenario.",
  conflict: "This confirmation conflicts with a saved submission.",
  unavailable: "Private scenario saving is unavailable.",
  cancelled: "The save was cancelled before submission.",
  timeout: "The save timed out before submission.",
};

function SavedLink({ id }: { id: string }) {
  return (
    <Link
      href={{ pathname: savedScenariosPath, query: { id } }}
      prefetch={false}
      className="oc-button justify-self-start"
    >
      Open saved scenario
    </Link>
  );
}

function verifyCandidate(intent: Intent) {
  return async function verify(form: FormData): Promise<SaveFormOutcome> {
    "use server";

    const outcome = await recoverSavedScenario(
      intent,
      form instanceof FormData ? form.get("candidate") : null,
    );
    return outcome.status === "matched"
      ? {
          message: "A private copy with the exact name and inputs was found.",
          content: <SavedLink id={outcome.id} />,
          complete: true,
        }
      : { message: "The save outcome is still unresolved." };
  };
}

function readCandidates(intent: Intent, afterId?: string) {
  return async function find(): Promise<SaveFormOutcome> {
    "use server";

    try {
      const { candidates, nextAfterId } = await readSaveCandidates(
        intent,
        afterId,
      );
      return {
        complete: true,
        content: (
          <>
            {candidates.length > 0 ? (
              <SaveScenarioForm
                label="Verify a private copy"
                action={verifyCandidate(intent)}
                button="Verify selected copy"
              >
                <label className="grid gap-1">
                  Matching name and revision
                  <select className="oc-input" name="candidate" required>
                    {candidates.map(({ id, name, created_at }) => (
                      <option key={id} value={id}>
                        {name} · {created_at} · {id}
                      </option>
                    ))}
                  </select>
                </label>
              </SaveScenarioForm>
            ) : (
              <p role="status">No matching names on this page.</p>
            )}
            {nextAfterId && (
              <SaveScenarioForm
                label="Find more private copies"
                action={readCandidates(intent, nextAfterId)}
                button="Check next page"
              />
            )}
          </>
        ),
      };
    } catch {
      return { message: "The private list could not be verified." };
    }
  };
}

function SaveRecovery({ intent }: { intent: Intent }) {
  return (
    <SaveScenarioForm
      label="Recover uncertain save"
      action={readCandidates(intent)}
      button="Check private library"
    />
  );
}

function confirmSave(intent: Intent) {
  return async function confirm(form: FormData): Promise<SaveFormOutcome> {
    "use server";

    const outcome = await commitSavedScenario(
      intent,
      form instanceof FormData ? form.getAll("confirm") : null,
    );
    switch (outcome.status) {
      case "saved":
        return {
          message: "Private scenario saved.",
          content: <SavedLink id={outcome.id} />,
          complete: true,
        };
      case "ambiguous":
        return {
          message:
            "The save outcome is uncertain. Check the private library for a matching copy.",
          content: <SaveRecovery intent={intent} />,
          complete: true,
        };
      default:
        return {
          message: saveMessages[outcome.status],
          complete: outcome.status !== "unconfirmed",
        };
    }
  };
}

function prepareSave(draft: Draft) {
  return async function prepare(form: FormData): Promise<SaveFormOutcome> {
    "use server";

    const names = form instanceof FormData ? form.getAll("name") : [];
    const intent = createSavedScenarioIntent(
      draft,
      names.length === 1 ? names[0] : null,
    );
    if (!intent)
      return {
        message:
          "Enter a scenario name of 1 to 120 characters with no leading or trailing spaces.",
      };

    const { name, revision, envelope } = intent.save;
    const action = intent.originalId ? "duplicate" : "save";
    return {
      complete: true,
      content: (
        <SaveScenarioForm
          label={`Confirm private scenario ${action}`}
          action={confirmSave(intent)}
          button={`Confirm private ${action}`}
          recovery={<SaveRecovery intent={intent} />}
        >
          <p className="break-words">
            <bdi>{name}</bdi> · Ledger revision <bdi>{revision}</bdi>
            {" · Engine "}
            <bdi>{envelope.engine_version}</bdi>
          </p>
          <label className="flex items-baseline gap-2">
            <input type="checkbox" name="confirm" value="yes" required />
            Create this private copy from the confirmed results.
          </label>
        </SaveScenarioForm>
      ),
    };
  };
}

export function SaveScenario({ draft }: { draft: Draft }) {
  return (
    <SaveScenarioForm
      label="Name private scenario"
      action={prepareSave(draft)}
      button={
        draft.originalId ? "Review private duplicate" : "Review private save"
      }
    >
      <label className="grid gap-1">
        Scenario name
        <input className="oc-input" name="name" required />
      </label>
    </SaveScenarioForm>
  );
}
