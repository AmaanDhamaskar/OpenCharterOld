import {
  encodeAgentFrame,
  projectLedgerWireSubjectLabel,
  projectVaultWireEvidence,
  type AgentRunGrant,
  type AgentWireEvent,
} from "@opencharter/core";
import { proposeFinancing } from "../../skills/drafts/financing.ts";
import { draftRecordSummary } from "../../skills/drafts/record-summary.ts";
import { answerLedger, type ReadLedger } from "../../skills/ledger/answer.ts";
import {
  answerVaultQuestion,
  type VaultAnswerReaders,
} from "../../skills/vault/answer.ts";
import { canRunAssistantSkill, type AssistantSkillPlan } from "./plan.ts";
import {
  matchesAssistantSkillReaders,
  type AssistantSkillReaders,
  type ObligationRead,
} from "./readers.ts";

type FinalEvent = Extract<AgentWireEvent, { type: "final" }>;
type Result = FinalEvent["result"];
type Failure = Extract<Result, { kind: "failure" }>;
type Obligations = Extract<
  Result,
  { kind: "obligations_answer" }
>["obligations"];

type SkillDependencies = Readonly<{
  checkAccess: (
    binding: AssistantSkillPlan["request"]["binding"],
    grant: AgentRunGrant,
    signal: AbortSignal,
  ) => Promise<boolean>;
  readers?: AssistantSkillReaders;
  interpretFinancingOffline?: (
    question: string,
    signal: AbortSignal,
  ) => Promise<unknown>;
  signal?: AbortSignal;
}>;

type Outcome = { result: Result; gaps?: readonly string[] };

type DispatchResult = {
  event: FinalEvent;
  history?: {
    request: AssistantSkillPlan["request"];
    call: AssistantSkillPlan["call"];
    result: Result;
    gaps: readonly string[];
  };
};

const failure = (code: Failure["code"]): Failure => ({ kind: "failure", code });
const missing = () =>
  ({ kind: "incomplete", reason: "missing_evidence" }) as const;
const partialRecord = () =>
  ({ kind: "incomplete", reason: "partial_record" }) as const;
const partialSearchGap = "The document search covered only part of the record.";
const unsupported = () =>
  ({ kind: "incomplete", reason: "unsupported" }) as const;

async function ledgerResult(
  plan: AssistantSkillPlan,
  grant: AgentRunGrant,
  readLedger: ReadLedger,
  signal: AbortSignal,
): Promise<Outcome> {
  const command = plan.request.command;
  if (command.task !== "equity_cap_table") return { result: failure("denied") };
  const { revision, asOf, question, output } = command;
  const answer = await answerLedger(
    grant,
    plan.call,
    { revision, asOf, question },
    readLedger,
    signal,
  );
  if (answer.status === "denied") return { result: failure("denied") };
  if (output === "record_summary") {
    const draft = draftRecordSummary(grant, {
      ledger: { grant, answer, revision, asOf },
    });
    if (draft.status !== "draft") return { result: failure("denied") };
    const shares = draft.capitalization;
    return {
      result: {
        kind: "record_draft",
        ledger: shares && {
          question: { kind: shares.measure },
          value: shares.value,
          evidence: shares.citation,
        },
        vault: null,
        partialSearch: false,
      },
      gaps: draft.gaps,
    };
  }
  if (answer.status !== "answered") return { result: missing() };
  const subjectLabel =
    answer.presentation &&
    projectLedgerWireSubjectLabel(answer.presentation.subjectLabel);
  return {
    result: {
      kind: "ledger_answer",
      ledger: {
        question: answer.question,
        value: answer.value,
        evidence: answer.evidence,
        ...(subjectLabel === undefined ? {} : { subjectLabel }),
      },
    },
  };
}

async function vaultResult(
  plan: AssistantSkillPlan,
  grant: AgentRunGrant,
  readers: VaultAnswerReaders,
  signal: AbortSignal,
): Promise<Outcome> {
  const command = plan.request.command;
  if (command.task !== "vault_read") return { result: failure("denied") };

  // T24 checks these exact page pins against the live reader receipt before
  // returning any evidence. Use its final pins for the T25 draft selection.
  let currentVersions: ReadonlyMap<string, string> = new Map();
  const answer = await answerVaultQuestion(
    {
      checkAccess: async (scope, pages, readSignal) => {
        const receipt = await readers.checkAccess(scope, pages, readSignal);
        currentVersions = new Map(
          pages.map(({ documentId, versionId }) => [documentId, versionId]),
        );
        return receipt;
      },
      search: (scope, query, budget, readSignal) =>
        readers.search(scope, query, budget, readSignal),
      readPage: (scope, page, readSignal) =>
        readers.readPage(scope, page, readSignal),
    },
    grant,
    plan.call,
    signal,
  );

  // T24 emits this fixed outcome only after verifying a partial search.
  const emptyPartial =
    answer.original.length === 0 &&
    answer.status === "incomplete" &&
    answer.message === "The document search was partial.";

  if (command.output === "record_summary") {
    const draft = draftRecordSummary(grant, {
      vault: { grant, answer, currentVersions },
    });
    if (draft.status !== "draft") return { result: failure("denied") };
    // T39 requires an excerpt to set partialSearch on a record draft.
    if (emptyPartial) {
      return {
        result: partialRecord(),
        gaps: [...draft.gaps, partialSearchGap],
      };
    }
    const documents = draft.documents;
    const vault = documents ? projectVaultWireEvidence(documents) : null;
    if (vault === undefined) return { result: missing() };
    return {
      result: {
        kind: "record_draft",
        ledger: null,
        vault,
        partialSearch: documents?.coverage === "partial",
      },
      gaps: draft.gaps,
    };
  }

  if (emptyPartial) {
    return { result: partialRecord(), gaps: [partialSearchGap] };
  }
  const vault = projectVaultWireEvidence(answer);
  if (!vault) return { result: missing() };
  return answer.status === "grounded"
    ? { result: { kind: "vault_answer", vault } }
    : {
        result: { ...partialRecord(), vault },
        gaps: [partialSearchGap],
      };
}

function obligationsResult(
  read: ObligationRead,
  companyId: string,
  selection: NonNullable<AssistantSkillPlan["complianceSelection"]>,
): Result {
  if (read.kind === "gap") {
    return read.reason === "missing_or_changed"
      ? missing()
      : failure(read.reason);
  }
  if (
    selection.kind === "exact" &&
    (read.coverage !== "complete" || read.facts.length !== 1)
  ) {
    return missing();
  }

  const obligations: Obligations = [];
  const ids = new Set<string>();
  for (const fact of read.facts) {
    const { citation, obligationId, revision, source, status, dueOn } = fact;
    if (
      citation.kind !== "manual_obligation" ||
      citation.companyId !== companyId ||
      citation.obligationId !== obligationId ||
      citation.revision !== revision ||
      (selection.status !== undefined && status !== selection.status) ||
      (selection.kind === "exact" &&
        (obligationId !== selection.obligationId ||
          revision !== selection.revision)) ||
      ids.has(obligationId)
    ) {
      return missing();
    }
    ids.add(obligationId);
    obligations.push({
      obligationId,
      revision,
      status,
      dueOn,
      title: source.title,
    });
  }
  return read.coverage === "partial"
    ? partialRecord()
    : { kind: "obligations_answer", obligations };
}

async function execute(
  plan: AssistantSkillPlan,
  grant: AgentRunGrant,
  readers: AssistantSkillReaders | undefined,
  interpretFinancingOffline: SkillDependencies["interpretFinancingOffline"],
  signal: AbortSignal,
): Promise<Outcome> {
  const { readLedger, vaultReaders, readObligations } = readers ?? {};
  const { command, binding } = plan.request;
  switch (command.task) {
    case "equity_cap_table":
      if (readLedger) return ledgerResult(plan, grant, readLedger, signal);
      break;
    case "vault_read":
      if (vaultReaders) return vaultResult(plan, grant, vaultReaders, signal);
      break;
    case "compliance_obligations":
      if (readObligations && plan.complianceSelection) {
        const read = await readObligations(plan.call, signal);
        return {
          result: obligationsResult(
            read,
            binding.run.companyId,
            plan.complianceSelection,
          ),
        };
      }
      break;
    case "equity_simulation":
      if (interpretFinancingOffline) {
        const interpretOffline = (question: string) =>
          interpretFinancingOffline(question, signal);
        const draft = await proposeFinancing(
          grant,
          { grant, text: command.question },
          { interpretOffline },
        );
        if (draft.status === "denied") return { result: failure("denied") };
        if (draft.status === "unsupported") return { result: unsupported() };
        return {
          result: {
            kind: "financing_draft",
            requiresConfirmation: draft.requiresConfirmation,
            proposal: draft.proposal,
          },
        };
      }
      break;
    case "compliance_close":
      return { result: failure("denied") };
  }
  return { result: failure("unavailable") };
}

function failed(code: Failure["code"]): DispatchResult {
  return { event: { type: "final", result: failure(code) } };
}

/** Dispatch a prepared selection once per graph step with live authority. */
export async function runAssistantSkill(
  plan: AssistantSkillPlan,
  grant: AgentRunGrant,
  dependencies: SkillDependencies,
  proposedCall?: unknown,
): Promise<DispatchResult> {
  const { checkAccess, readers, interpretFinancingOffline } = dependencies;
  if (
    !canRunAssistantSkill(plan, grant, proposedCall) ||
    (readers !== undefined && !matchesAssistantSkillReaders(plan, readers))
  ) {
    return failed("denied");
  }

  const parent = dependencies.signal;
  const timeout = AbortSignal.timeout(25_000);
  const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
  const stopped = () => failed(parent?.aborted ? "cancelled" : "timeout");
  if (signal.aborted) return stopped();

  const request = plan.request;
  const check = async () => {
    signal.throwIfAborted();
    const allowed = await checkAccess(request.binding, grant, signal);
    signal.throwIfAborted();
    return allowed === true;
  };

  async function run(): Promise<DispatchResult> {
    if (!(await check())) return failed("denied");
    signal.throwIfAborted();
    const outcome = await execute(
      plan,
      grant,
      readers,
      interpretFinancingOffline,
      signal,
    );
    if (!(await check())) return failed("denied");
    signal.throwIfAborted();
    if (outcome.result.kind === "failure") return failed(outcome.result.code);

    const event: FinalEvent = { type: "final", result: outcome.result };
    // Validate the complete result against T39 correlation and byte limits.
    const valid = !!encodeAgentFrame(request, 1, event);
    if (!valid) event.result = missing();
    return {
      event,
      history: {
        request,
        call: plan.call,
        result: event.result,
        gaps: (valid && outcome.gaps) || [],
      },
    };
  }

  let stop = () => {};
  const aborted = new Promise<DispatchResult>((resolve) => {
    stop = () => resolve(stopped());
    signal.addEventListener("abort", stop, { once: true });
  });
  try {
    const result = await Promise.race([run(), aborted]);
    return signal.aborted ? stopped() : result;
  } catch {
    return signal.aborted ? stopped() : failed("unavailable");
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
