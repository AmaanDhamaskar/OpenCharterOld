import * as React from "react";
import { createRoot } from "react-dom/client";
import { AssistantResults } from "../../../apps/web/components/agent/results";
import {
  AssistantSourceViewer,
  useOpenAssistantCitation,
} from "../../../apps/web/components/agent/source";
import "./fixtures.css";

const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const title = '<img src=x onerror="alert(1)"> javascript:alert(1)';
const quote = "🦉";
const original = {
  documentId: id(1),
  versionId: id(2),
  title,
  page: 17,
  start: 30,
  end: 32,
  quote,
};
const result = {
  kind: "vault_answer",
  vault: { original: [original], reviewed: [] },
};

function Results() {
  const openCitation = useOpenAssistantCitation();
  return (
    <>
      <input aria-label="Panel draft" />
      <AssistantResults result={result} onOpenCitation={openCitation} />
    </>
  );
}

function Fixture() {
  const [context, setContext] = React.useState(0);
  const options = new globalThis.URLSearchParams(globalThis.location.search);

  React.useEffect(() => {
    const changeContext = () => setContext((original) => original + 1);
    globalThis.addEventListener("change-source-context", changeContext);
    return () =>
      globalThis.removeEventListener("change-source-context", changeContext);
  }, []);

  async function loadSource(locator, signal) {
    if (context === 0 && options.has("defer")) {
      signal.addEventListener(
        "abort",
        () => {
          globalThis.document.body.dataset.sourceAborted = "true";
        },
        { once: true },
      );
      // Simulate a response that arrives after its caller has cancelled.
      await new Promise((resolve) =>
        globalThis.addEventListener("release-source", resolve, { once: true }),
      );
      return { ...locator, title: "Stale source", quote, versionNumber: 2 };
    }
    if (context > 0 || options.has("unavailable")) return null;
    return { ...locator, title, quote, versionNumber: 2 };
  }

  return (
    <main className="p-4">
      <AssistantSourceViewer
        contextKey={String(context)}
        loadSource={loadSource}
      >
        <Results />
      </AssistantSourceViewer>
    </main>
  );
}

const root = globalThis.document.getElementById("root");
createRoot(root).render(<Fixture />);
