import { useState } from "react";
import { createRoot } from "react-dom/client";
import { EquityEvidencePicker } from "../../../apps/web/components/equity/evidence-picker";
import type {
  EquityEvidenceChoice,
  EquityEvidenceChoices,
} from "../../../apps/web/lib/equity/evidence-picker-contract";

const original = {
  documentId: "10000000-0000-4000-8000-000000000001",
  versionId: "10000000-0000-4000-8000-000000000002",
  page: 0,
  title: "Fictional <agreement>",
  versionNumber: 1,
};
const sameTitle = {
  ...original,
  documentId: "10000000-0000-4000-8000-000000000003",
  versionId: "10000000-0000-4000-8000-000000000004",
};
const laterVersion = {
  ...sameTitle,
  versionId: "10000000-0000-4000-8000-000000000005",
  versionNumber: 2,
  page: 1,
};
const pages = [[original, sameTitle], [laterVersion]];

function selectionValue(choice: EquityEvidenceChoice | null) {
  return choice ? `${choice.documentId}/${choice.versionId}` : "None";
}

function Fixture() {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<EquityEvidenceChoices>({
    instrument: null,
    consent: null,
  });

  return (
    <>
      <EquityEvidencePicker
        choices={pages[page]}
        selected={selected}
        page={page}
        nextPage={page + 1 < pages.length ? page + 1 : null}
        onSelectionChange={(kind, choice) =>
          setSelected((current) => ({ ...current, [kind]: choice }))
        }
        onPageChange={setPage}
      />
      <output aria-label="Selected instrument version">
        {selectionValue(selected.instrument)}
      </output>
      <output aria-label="Selected consent version">
        {selectionValue(selected.consent)}
      </output>
    </>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<Fixture />);
