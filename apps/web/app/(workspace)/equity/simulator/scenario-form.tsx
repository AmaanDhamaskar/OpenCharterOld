"use client";

import type { SimulationInputs } from "@opencharter/equity/server";
import { type FormEvent, useState, useTransition } from "react";
import { Field, StructuredField } from "./fields";
import { FinancingFields } from "./financing-fields";
import { OpeningFields, type OpeningChoices } from "./opening-fields";
import type { confirmSimulation } from "./server";

type SimulationAction = ReturnType<typeof confirmSimulation>;
type Outcome = Awaited<ReturnType<SimulationAction>>;

export function ScenarioForm({
  simulateAction,
  openingDate,
  revision,
  choices,
  preset,
  duplicateTerms,
}: {
  simulateAction: SimulationAction;
  openingDate: string | null;
  revision: string;
  choices: OpeningChoices | null;
  preset: SimulationInputs | null;
  duplicateTerms?: Pick<SimulationInputs, "currency" | "financing" | "exit">;
}) {
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const duplicate = duplicateTerms !== undefined;
  const terms = duplicateTerms ?? preset;
  const instruments = choices?.instruments ?? [];
  const first = instruments[0];
  const kind =
    terms?.financing.kind ??
    (first?.instrumentType === "SAFE" ? "safes" : first ? "notes" : "priced");
  const currency = terms?.currency ?? first?.principal.currency ?? "USD";
  const exit = terms?.exit;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setOutcome(null);
    startTransition(async () => {
      try {
        setOutcome(await simulateAction(form));
      } catch {
        setOutcome({
          error: "Simulation is unavailable. Reload and try again.",
        });
      }
    });
  }

  return (
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <form
        method="post"
        onSubmit={submit}
        onChange={() => setOutcome(null)}
        aria-label="Hypothetical scenario inputs"
        className="h-fit min-w-0 rounded-lg border border-dashed border-outline p-4"
      >
        <fieldset disabled={pending} className="grid min-w-0 gap-4">
          <legend className="px-1 font-semibold">
            {duplicate
              ? "Edit a private duplicate"
              : preset
                ? "Fictional Series A SAFE example"
                : "Hypothetical scenario"}
          </legend>
          <p className="text-text-secondary">
            Confirm the opening and terms to calculate a temporary scenario. The
            approved ledger stays read-only.
          </p>
          {duplicate ? (
            <p className="text-text-secondary">
              Opening fixed to the saved copy at ledger revision{" "}
              <bdi>{revision}</bdi>.
            </p>
          ) : (
            <OpeningFields
              choices={choices}
              baseline={preset?.baseline}
              openingDate={openingDate}
              revision={revision}
            />
          )}
          <FinancingFields
            financing={terms?.financing}
            initialCurrency={currency}
            instruments={instruments}
            initialKind={kind}
            onEdit={() => setOutcome(null)}
            compact={duplicate}
          />
          <details
            open={exit ? true : undefined}
            className="grid min-w-0 gap-2"
          >
            <summary className="cursor-pointer font-semibold">
              Optional exit terms
            </summary>
            <Field
              name="proceeds"
              label="Exit proceeds"
              inputMode="decimal"
              defaultValue={exit?.proceeds.amount}
            />
            <Field
              name="payoutScale"
              label="Payout decimal places"
              inputMode="numeric"
              defaultValue={String(exit?.payoutScale ?? 2)}
            />
            <StructuredField
              name="exitClasses"
              compact={duplicate}
              label="Exit class elections (JSON)"
              value={
                exit?.classes ??
                (preset && !duplicate
                  ? [
                      { classId: "common", kind: "common" },
                      ...[
                        "round-preferred",
                        "safe-a-preferred",
                        "safe-b-preferred",
                      ].map((classId) => ({
                        classId,
                        kind: "preferred",
                        preferred: {
                          seniority: "1",
                          preferenceMultiple: "1",
                          election: "retain",
                          participation: "none",
                          conversionAllowed: true,
                        },
                      })),
                    ]
                  : [])
              }
              description="Enter every class with outstanding stock at close. Leave proceeds empty to run the financing alone."
            />
          </details>
          <button
            type="submit"
            className="oc-button justify-self-start"
            data-variant="primary"
          >
            Confirm inputs and simulate
          </button>
        </fieldset>
      </form>
      <div className="grid min-w-0 content-start gap-3" aria-busy={pending}>
        <p role="status">
          {pending
            ? "Calculating scenario…"
            : outcome?.results
              ? "Simulation complete."
              : ""}
        </p>
        {outcome?.error && <p role="alert">{outcome.error}</p>}
        {outcome?.results}
      </div>
    </div>
  );
}
