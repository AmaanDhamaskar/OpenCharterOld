import type { createAssistantGraph } from "@opencharter/agent";
import {
  deriveAgentRunGrant,
  parseAgentToolCall,
  type AgentRunGrant,
  type AgentWireEvent,
  type ReviewRequest,
} from "@opencharter/core";
import { isDeepStrictEqual } from "node:util";
import type { createAgentRunReaders } from "../readers/index.ts";

type Plan = Parameters<
  Parameters<typeof createAssistantGraph>[0]["verifyResult"]
>[0];
type Result = Extract<AgentWireEvent, { type: "final" }>["result"];
type Vault = Extract<Result, { kind: "vault_answer" }>["vault"];
type Ledger = Extract<Result, { kind: "ledger_answer" }>["ledger"];
type Readers = ReturnType<typeof createAgentRunReaders>;

async function verifyLedger(
  plan: Plan,
  ledger: Ledger,
  grant: AgentRunGrant,
  readers: NonNullable<Readers>,
  signal: AbortSignal,
) {
  const { command } = plan.request;
  if (command.task !== "equity_cap_table" || !readers.readLedger) return false;
  const { revision, asOf } = command;
  const { companyId, userId, membershipId, membershipUpdatedAt } = grant;
  const scope = {
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    revision,
    asOf,
  };
  const current = await readers.readLedger(scope, signal);
  const { snapshot, complete, asOf: cutoff } = current;
  signal.throwIfAborted();
  if (
    !complete ||
    cutoff !== asOf ||
    snapshot.companyId !== companyId ||
    snapshot.revision !== revision ||
    ledger.evidence.companyId !== companyId ||
    ledger.evidence.revision !== revision ||
    ledger.evidence.asOf !== asOf
  ) {
    return false;
  }

  const rows = new Map(snapshot.objects.map((row) => [row.id, row]));
  return ledger.evidence.lines.every((line) => {
    const row = rows.get(line.rowId);
    return (
      row?.company_id === companyId &&
      row.ocf_id === line.ocfId &&
      row.object_type === line.objectType &&
      row.ledger_revision === line.postedRevision &&
      row.position === line.position
    );
  });
}

async function verifyVault(
  plan: Plan,
  vault: Vault,
  readers: NonNullable<Readers>,
  signal: AbortSignal,
) {
  const { command, binding } = plan.request;
  if (command.task !== "vault_read" || !readers.vaultReaders) return false;
  const { companyId, userId, membershipId, membershipUpdatedAt, workspace } =
    binding.run;
  const scope = {
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    workspace,
  };
  const targets = new Map<string, ReviewRequest>();
  // T39 requires each reviewed term to be within an original span on its page.
  for (const { documentId, versionId, page } of vault.original) {
    targets.set(`${versionId}:${page}`, { documentId, versionId, page });
  }
  const pages = [...targets.values()];
  const receipt = await readers.vaultReaders.checkAccess(scope, pages, signal);
  const current = deriveAgentRunGrant(receipt.authority, binding.run);
  return (
    current !== undefined &&
    parseAgentToolCall(current, plan.call) !== undefined &&
    isDeepStrictEqual(receipt.scope, scope) &&
    receipt.sources.length === pages.length &&
    receipt.sources.every((source, index) => {
      const { documentId, versionId, page } = pages[index];
      return (
        source.documentId === documentId &&
        source.versionId === versionId &&
        source.page === page &&
        source.workspace === workspace &&
        source.current === true &&
        source.status === "ready" &&
        source.privileged === false &&
        source.sealed === false
      );
    })
  );
}

/** Reauthorize the exact evidence carried by the authenticated graph result. */
export async function verifyAssistantResult(
  plan: Plan,
  grant: AgentRunGrant,
  { result }: Extract<AgentWireEvent, { type: "final" }>,
  signal: AbortSignal,
  createReaders: () => Readers,
): Promise<boolean> {
  const ledger = "ledger" in result ? result.ledger : undefined;
  const vault = "vault" in result ? result.vault : undefined;
  if (!ledger && !vault && result.kind !== "obligations_answer") {
    return result.kind === "incomplete" || result.kind === "financing_draft";
  }

  const readers = createReaders();
  if (!readers) return false;
  if (ledger) return verifyLedger(plan, ledger, grant, readers, signal);
  if (vault) return verifyVault(plan, vault, readers, signal);
  if (result.kind !== "obligations_answer") return false;

  const current = await readers.readObligations(plan.call, signal);
  return (
    current.kind === "verified" &&
    current.coverage === "complete" &&
    isDeepStrictEqual(
      result.obligations,
      current.facts.map(
        ({ obligationId, revision, status, dueOn, source }) => ({
          obligationId,
          revision,
          status,
          dueOn,
          title: source.title,
        }),
      ),
    )
  );
}
