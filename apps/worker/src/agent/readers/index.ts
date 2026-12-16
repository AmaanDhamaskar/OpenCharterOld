import { parseAgentToolCall, type AgentRunGrant } from "@opencharter/core";
import type { CompanyKeyWrapper } from "@opencharter/signing";
import type { VaultAnswerReaders } from "../../../../../packages/agent/src/skills/vault/answer.ts";
import type { AgentJournalSession } from "../journal/schema.ts";
import {
  createComplianceReader,
  type ComplianceReadResult,
  type ComplianceSelection,
} from "./compliance/index.ts";
import { createComplianceTransport } from "./compliance/transport.ts";
import { createAgentLedgerReader } from "./ledger.ts";
import {
  bindAgentReadSession,
  type BoundAgentReadSession,
} from "./run-session.ts";
import { createVaultAnswerReaders } from "./vault/index.ts";

type ReadInputs = Readonly<{
  session: AgentJournalSession;
  originalSessionId: string;
  grant: AgentRunGrant;
  ledgerRevision?: string;
  complianceSelection?: ComplianceSelection;
  companyKeys?: Pick<CompanyKeyWrapper, "unwrapCompanyKey">;
}>;

function bindVaultReaders(
  readers: NonNullable<ReturnType<typeof createVaultAnswerReaders>>,
  active: BoundAgentReadSession,
): VaultAnswerReaders {
  async function checked<T>(
    signal: AbortSignal,
    operation: (bounded: AbortSignal) => Promise<T>,
  ) {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
    try {
      await active.checkRun(bounded);
      const result = await operation(bounded);
      await active.checkRun(bounded);
      return result;
    } catch {
      throw new Error("Vault evidence is unavailable.");
    }
  }

  return {
    checkAccess: (scope, pages, signal) =>
      checked(signal, (bounded) => readers.checkAccess(scope, pages, bounded)),
    search: (scope, query, budget, signal) =>
      checked(signal, (bounded) =>
        readers.search(scope, query, budget, bounded),
      ),
    readPage: (scope, page, signal) =>
      checked(signal, (bounded) => readers.readPage(scope, page, bounded)),
  };
}

/** Create private reader capabilities from verified, server-owned run inputs. */
export function createAgentRunReaders(
  env: NodeJS.ProcessEnv,
  input: ReadInputs,
) {
  const transport = createComplianceTransport(env);
  if (!transport) return null;
  const { grant, originalSessionId, companyKeys, ledgerRevision } = input;
  const capTable = parseAgentToolCall(grant, {
    tool: "read_cap_table",
    input: {},
  });
  const vault = parseAgentToolCall(grant, {
    tool: "read_vault",
    input: { query: "record" },
  });
  const obligations = parseAgentToolCall(grant, {
    tool: "read_obligations",
    input: {},
  });
  if (!capTable && !vault && !obligations) return null;

  try {
    const active = bindAgentReadSession(
      input.session,
      originalSessionId,
      grant,
      transport,
    );
    const ledger =
      capTable && ledgerRevision !== undefined
        ? createAgentLedgerReader(env, grant, active, ledgerRevision)
        : null;
    const vaultReader =
      vault && companyKeys
        ? createVaultAnswerReaders(env, grant, active.accessToken, companyKeys)
        : null;
    const selection = input.complianceSelection && {
      ...input.complianceSelection,
    };
    const compliance =
      obligations && selection ? createComplianceReader(env) : null;
    const session = {
      run: active.run,
      runId: active.runId,
      accessToken: active.accessToken,
    };

    return {
      readLedger: ledger,
      vaultReaders: vaultReader && bindVaultReaders(vaultReader, active),
      async readObligations(
        call: unknown,
        signal: AbortSignal,
      ): Promise<ComplianceReadResult> {
        if (parseAgentToolCall(grant, call)?.tool !== "read_obligations") {
          return { kind: "gap", reason: "denied" };
        }
        if (!compliance || !selection) {
          return { kind: "gap", reason: "unavailable" };
        }
        return compliance.read({
          session,
          originalSessionId,
          grant,
          selection,
          signal,
        });
      },
    };
  } catch {
    return null;
  }
}
