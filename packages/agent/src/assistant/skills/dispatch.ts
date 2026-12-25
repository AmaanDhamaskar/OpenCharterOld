import {
  encodeAgentFrame,
  projectLedgerWireSubjectLabel,
  projectVaultWireEvidence,
  type AgentRunGrant,
  type AgentWireEvent,
} from "@opencharter/core";
import {
  proposeFinancing,
  type FinancingModelInput,
} from "../../skills/drafts/financing.ts";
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
  interpretFinancingDraft?: (
    input: FinancingModelInput,
    signal: AbortSignal,
  ) => Promise<unknown>;
  signal?: AbortSignal;
}>;

type Outcome = { result: Result; gaps?: readonly string[] };
type Invoke = <T>(call: () => Promise<T>) => Promise<T>;
type FailureSource = "returned" | "threw" | "access_check" | "aborted";

type DispatchResult = {
  event: FinalEvent;
  history?: {
    request: AssistantSkillPlan["request"];
    call: AssistantSkillPlan["call"];
    result: Result;
    gaps: readonly string[];
  };
  failedAttempt?: {
    tool: AssistantSkillPlan["call"]["tool"];
    code: Failure["code"];
    source: FailureSource;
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
    if (!shares) return { result: missing(), gaps: draft.gaps };
    return {
      result: {
        kind: "record_draft",
        ledger: {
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
  invoke: Invoke,
): Promise<Outcome> {
  const command = plan.request.command;
  if (command.task !== "vault_read") return { result: failure("denied") };

  // T24 checks these exact page pins against the live reader receipt before
  // returning any evidence. Use its final pins for the T25 draft selection.
  let currentVersions: ReadonlyMap<string, string> = new Map();
  const answer = await answerVaultQuestion(
    {
      checkAccess: async (scope, pages, readSignal) => {
        const receipt = await invoke(() =>
          readers.checkAccess(scope, pages, readSignal),
        );
        currentVersions = new Map(
          pages.map(({ documentId, versionId }) => [documentId, versionId]),
        );
        return receipt;
      },
      search: (scope, query, budget, readSignal) =>
        invoke(() => readers.search(scope, query, budget, readSignal)),
      readPage: (scope, page, readSignal) =>
        invoke(() => readers.readPage(scope, page, readSignal)),
    },
    grant,
    plan.call,
    signal,
  );

  // T24 emits this fixed outcome only after verifying a partial search.
  const partial =
    answer.status === "incomplete" &&
    answer.message === "The document search was partial.";

  if (command.output === "record_summary") {
    const draft = draftRecordSummary(grant, {
      vault: { grant, answer, currentVersions },
    });
    if (draft.status !== "draft") return { result: failure("denied") };
    const documents = draft.documents;
    const gaps =
      partial && documents?.coverage !== "partial"
        ? [...draft.gaps, partialSearchGap]
        : draft.gaps;
    const vault = documents && projectVaultWireEvidence(documents);
    // T39 requires an excerpt to set partialSearch on a record draft.
    if (!vault) return { result: partial ? partialRecord() : missing(), gaps };
    return {
      result: {
        kind: "record_draft",
        ledger: null,
        vault,
        partialSearch: partial,
      },
      gaps,
    };
  }

  const vault = projectVaultWireEvidence(answer);
  if (partial) {
    return {
      result: vault ? { ...partialRecord(), vault } : partialRecord(),
      gaps: [partialSearchGap],
    };
  }
  return { result: vault ? { kind: "vault_answer", vault } : missing() };
}

function obligationsResult(
  read: ObligationRead,
  companyId: string,
  selection: NonNullable<AssistantSkillPlan["complianceSelection"]>,
): Result {
  if (read.kind === "gap") {
    switch (read.reason) {
      case "missing_or_changed":
        return missing();
      case "denied":
      case "cancelled":
      case "timeout":
        return failure(read.reason);
      default:
        return failure("unavailable");
    }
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
  {
    readers,
    interpretFinancingOffline,
    interpretFinancingDraft,
  }: SkillDependencies,
  signal: AbortSignal,
  invoke: Invoke,
): Promise<Outcome> {
  const { readLedger, vaultReaders, readObligations } = readers ?? {};
  const { command, binding } = plan.request;
  switch (command.task) {
    case "equity_cap_table":
      if (readLedger) {
        return ledgerResult(
          plan,
          grant,
          (scope, readSignal) => invoke(() => readLedger(scope, readSignal)),
          signal,
        );
      }
      break;
    case "vault_read":
      if (vaultReaders) {
        return vaultResult(plan, grant, vaultReaders, signal, invoke);
      }
      break;
    case "compliance_obligations":
      if (readObligations && plan.complianceSelection) {
        const read = await invoke(() => readObligations(plan.call, signal));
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
          invoke(() => interpretFinancingOffline(question, signal));
        const draft = await proposeFinancing(
          grant,
          { grant, text: command.question },
          {
            interpretOffline,
            model: interpretFinancingDraft && {
              enabled: true,
              interpret: (input) =>
                invoke(() => interpretFinancingDraft(input, signal)),
            },
          },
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

/** Dispatch a prepared selection once per graph step with live authority. */
export async function runAssistantSkill(
  plan: AssistantSkillPlan,
  grant: AgentRunGrant,
  dependencies: SkillDependencies,
  proposedCall?: unknown,
): Promise<DispatchResult> {
  const { checkAccess, readers, interpretFinancingDraft } = dependencies;
  if (
    !canRunAssistantSkill(plan, grant, proposedCall) ||
    (readers !== undefined && !matchesAssistantSkillReaders(plan, readers))
  ) {
    return { event: { type: "final", result: failure("denied") } };
  }

  let attempted = false;
  let threw = false;
  const attemptMetadata = (code: Failure["code"], source: FailureSource) =>
    attempted ? { failedAttempt: { tool: plan.call.tool, code, source } } : {};
  const failed = (
    code: Failure["code"],
    source: FailureSource,
  ): DispatchResult => ({
    event: { type: "final", result: failure(code) },
    ...attemptMetadata(code, source),
  });

  const parent = dependencies.signal;
  const timeout = AbortSignal.timeout(25_000);
  const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
  const stopped = () =>
    failed(parent?.aborted ? "cancelled" : "timeout", "aborted");
  if (signal.aborted) return stopped();

  const request = plan.request;
  const check = async () => {
    signal.throwIfAborted();
    const allowed = await checkAccess(request.binding, grant, signal);
    signal.throwIfAborted();
    return allowed === true;
  };

  const invoke: Invoke = async (call) => {
    signal.throwIfAborted();
    attempted = true;
    try {
      return await call();
    } catch (error) {
      threw = true;
      throw error;
    }
  };

  async function run(): Promise<DispatchResult> {
    if (!(await check())) return failed("denied", "access_check");
    let outcome: Outcome;
    let draftAccessDenied = false;
    try {
      outcome = await execute(
        plan,
        grant,
        {
          ...dependencies,
          interpretFinancingDraft:
            interpretFinancingDraft &&
            (async (input, signal) => {
              draftAccessDenied = !(await check());
              if (!draftAccessDenied) {
                return interpretFinancingDraft(input, signal);
              }
            }),
        },
        signal,
        invoke,
      );
    } catch {
      threw = true;
      outcome = { result: failure("unavailable") };
    }
    if (!(await check()) || draftAccessDenied) {
      return failed("denied", "access_check");
    }
    const { result, gaps } = outcome;
    if (result.kind === "failure") {
      return failed(result.code, threw ? "threw" : "returned");
    }

    const event: FinalEvent = { type: "final", result };
    // Keep verified coverage and T25 gaps when the frame cannot carry evidence.
    if (!encodeAgentFrame(request, 1, event)) {
      const partial =
        (result.kind === "incomplete" && result.reason === "partial_record") ||
        (result.kind === "record_draft" && result.partialSearch);
      event.result = partial ? partialRecord() : missing();
    }
    return {
      event,
      history: {
        request,
        call: plan.call,
        result: event.result,
        gaps: gaps ?? [],
      },
      // T23–T25 can turn reader exceptions into incomplete outcomes.
      ...(threw ? attemptMetadata("unavailable", "threw") : {}),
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
    return signal.aborted ? stopped() : failed("unavailable", "access_check");
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
