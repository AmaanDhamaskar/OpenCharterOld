import type { AgentHistoryDetail } from "@opencharter/core";
import { visibleIdentifier } from "../../../lib/equity/visible-identifier";
import { AssistantResults } from "../results";
import { CivilDate } from "../results/presentation";
import { type Fact, Facts, Identifier } from "./facts";
import styles from "./history.module.css";

type History = Extract<AgentHistoryDetail["history"], { kind: "assistant" }>;
type Command = History["input"]["command"];
type Selection = NonNullable<History["input"]["selection"]>;
type Tool = NonNullable<History["tool"]>;
type LedgerQuestion = Extract<
  Command,
  { task: "equity_cap_table" }
>["question"];

const ledgerQuestions = {
  outstanding: "Outstanding shares",
  fully_diluted: "Fully diluted shares",
  holder: "Outstanding shares for holder",
  class: "Outstanding shares for class",
} satisfies Record<LedgerQuestion["kind"], string>;

const obligationStatuses = {
  open: "Open",
  completed: "Completed",
} satisfies Record<NonNullable<Selection["status"]>, string>;

function commandFacts(command: Command): Fact[] {
  if (command.task !== "equity_cap_table") {
    const facts: Fact[] = [
      ["Question", <bdi className={styles.verbatim}>{command.question}</bdi>],
    ];
    if (command.task === "vault_read") {
      facts.push([
        "Requested output",
        command.output === "answer" ? "Answer" : "Record summary",
      ]);
    }
    return facts;
  }

  const { question, asOf, revision, output } = command;
  const facts: Fact[] = [
    ["Question", ledgerQuestions[question.kind]],
    ["As of", <CivilDate date={asOf} />],
    ["Ledger revision", revision],
    ["Requested output", output === "answer" ? "Answer" : "Record summary"],
  ];
  if ("id" in question) {
    facts.push([
      question.kind === "holder" ? "Holder ID" : "Share class ID",
      <Identifier value={visibleIdentifier(question.id)} />,
    ]);
  }
  return facts;
}

function selectionFacts(selection: Selection): Fact[] {
  const status = selection.status
    ? obligationStatuses[selection.status]
    : "Any status";
  const facts: Fact[] = [
    [
      "Selection",
      selection.kind === "exact" ? "Exact obligation" : "Obligation list",
    ],
    ["Status filter", status],
  ];
  if (selection.kind === "exact") {
    facts.push(
      ["Obligation ID", <Identifier value={selection.obligationId} />],
      ["Obligation revision", selection.revision],
    );
  }
  return facts;
}

function toolFacts({ call, status }: Tool): Fact[] {
  const facts: Fact[] = [
    ["Tool", <Identifier value={call.tool} />],
    ["Recorded tool state", status === "selected" ? "Selected" : "Completed"],
  ];
  switch (call.tool) {
    case "read_cap_table":
      if (call.input.asOf) {
        facts.push(["Tool cutoff", <CivilDate date={call.input.asOf} />]);
      }
      break;
    case "read_vault":
      facts.push([
        "Tool query",
        <bdi className={styles.verbatim}>{call.input.query}</bdi>,
      ]);
      break;
    case "draft_simulation":
      if ("question" in call.input) {
        facts.push([
          "Tool question",
          <bdi className={styles.verbatim}>{call.input.question}</bdi>,
        ]);
      }
      break;
  }
  return facts;
}

export function AssistantHistory({ history }: { history: History }) {
  const { input, tool, output } = history;
  return (
    <>
      <section className={styles.stack}>
        <h2>Original input</h2>
        <Facts facts={commandFacts(input.command)} />
      </section>
      {input.selection && (
        <section className={styles.stack}>
          <h2>Recorded selection</h2>
          <Facts facts={selectionFacts(input.selection)} />
        </section>
      )}
      <section className={styles.stack}>
        <h2>Recorded tool</h2>
        {tool ? (
          <Facts facts={toolFacts(tool)} />
        ) : (
          <p>No tool selection is shown in this history.</p>
        )}
      </section>
      {output ? (
        <AssistantResults result={output} />
      ) : (
        <p>No assistant output is shown in this history.</p>
      )}
    </>
  );
}
