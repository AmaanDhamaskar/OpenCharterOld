import {
  getEquityPermissions,
  matchesEquityCommandContext,
  type EquityCommand,
  type EquityResponse,
} from "@opencharter/core";
import { EquityLedgerReadError } from "@opencharter/core/server/equity-ledger";
import {
  previewEquityPosting,
  type PostingPreviewResult,
  type PostingPreviewSnapshot,
} from "@opencharter/equity/server";
import type { EquityGrant } from "./equity-auth.ts";
import type { createSupabaseEquityRpc } from "./equity-rpc.ts";
import type { EquityRouteOptions } from "./equity.ts";
import type { PrivateFailureStatus } from "./private-http.ts";

type Storage = NonNullable<ReturnType<typeof createSupabaseEquityRpc>>;
type ReadLedger = (
  grant: EquityGrant,
  signal: AbortSignal,
) => Promise<PostingPreviewSnapshot>;
type Execution = Extract<EquityCommand, { command: "execute_approved" }>;
type Proposal = Exclude<EquityCommand, Execution>;
type Prepare = NonNullable<
  NonNullable<EquityRouteOptions["handlers"]>[EquityCommand["command"]]
>;
type Preparation = Awaited<ReturnType<Prepare>>;
type Ready = Extract<Preparation, { status: 200 }>;
type Reply = Awaited<ReturnType<Ready["run"]>>;

const storageStatus = {
  invalid: 400,
  denied: 403,
  inaccessible: 404,
  conflict: 409,
  capacity: 413,
  unavailable: 503,
  ambiguous: 503,
} as const;

// Native export capacity only needs valid metadata of the final encoded width.
// T69 derives the comparison cutoff from the ledger and retains import dates.
const capacityDates = {
  as_of: "2000-01-01",
  generated_at: "2000-01-01T00:00:00Z",
};

function reply(response: EquityResponse): Reply {
  return { status: 200, body: Buffer.from(JSON.stringify(response)) };
}

function prepared(
  command: EquityCommand,
  companyId: string,
  revision: string,
  run: Ready["run"],
): Ready {
  return {
    status: 200,
    context: {
      company_id: companyId,
      command: command.command,
      intent: command.intent,
      expected_revision: revision,
    },
    run,
  };
}

function previewFailure(
  result: Extract<PostingPreviewResult, { ok: false }>,
  invalid: 400 | 409,
): { status: PrivateFailureStatus } {
  switch (result.code) {
    case "collection_limit":
    case "reader_limit":
    case "export_limit":
      return { status: 413 };
    case "snapshot_mismatch":
      return { status: 503 };
    default:
      return { status: invalid };
  }
}

export function createEquityPostingHandlers({
  rpc,
  readLedger,
}: {
  rpc: Storage;
  readLedger: ReadLedger;
}): Record<EquityCommand["command"], Prepare> {
  async function readHead(
    command: EquityCommand,
    grant: EquityGrant,
    signal: AbortSignal,
  ) {
    try {
      signal.throwIfAborted();
      const snapshot = await readLedger(grant, signal);
      signal.throwIfAborted();
      if (snapshot.companyId !== grant.company_id)
        return { status: 503 } as const;
      if (snapshot.revision !== command.expected_revision)
        return { status: 409 } as const;
      return { status: 200, snapshot } as const;
    } catch (error) {
      if (error instanceof EquityLedgerReadError) {
        if (error.code === "unauthenticated") return { status: 401 } as const;
        if (error.code === "forbidden") return { status: 403 } as const;
        if (error.code === "changed") return { status: 409 } as const;
      }
      return { status: 503 } as const;
    }
  }

  async function prepareProposal(
    command: Proposal,
    grant: EquityGrant,
    signal: AbortSignal,
  ): Promise<Preparation> {
    const input = await rpc.prepareProposal(command, signal);
    if (!input.ok) return { status: storageStatus[input.error] };

    const head = await readHead(command, grant, signal);
    if (head.status !== 200) return head;
    const { snapshot } = head;
    const preview = previewEquityPosting(
      snapshot,
      {
        stage: "prepare",
        draft: {
          companyId: snapshot.companyId,
          expectedRevision: snapshot.revision,
          intent: command.intent,
          source: command.command === "propose_native" ? "native" : "external",
          ...input.data,
        },
      },
      capacityDates,
    );
    if (!preview.ok) return previewFailure(preview, 400);

    return prepared(
      command,
      snapshot.companyId,
      snapshot.revision,
      async () => {
        signal.throwIfAborted();
        const recorded = await rpc.writes.recordProposal(
          input.data,
          grant,
          signal,
        );
        return recorded.ok
          ? reply(recorded.data)
          : { status: storageStatus[recorded.error] };
      },
    );
  }

  async function prepareExecution(
    command: Execution,
    grant: EquityGrant,
    signal: AbortSignal,
  ): Promise<Preparation> {
    async function recoverDuringPreparation(missing: 404 | 409) {
      signal.throwIfAborted();
      const recovered = await rpc.reads.recoverPosting(command, grant, signal);
      if (!recovered.ok)
        return {
          status:
            recovered.error === "inaccessible"
              ? missing
              : storageStatus[recovered.error],
        };
      const { receipt } = recovered.data;
      return prepared(
        command,
        receipt.company_id,
        receipt.expected_revision,
        async () => reply(recovered.data),
      );
    }

    const input = await rpc.reads.readExecutionInput(command, grant, signal);
    if (!input.ok) {
      if (input.error === "inaccessible") return recoverDuringPreparation(404);
      return { status: storageStatus[input.error] };
    }

    const head = await readHead(command, grant, signal);
    if (head.status === 409) return recoverDuringPreparation(409);
    if (head.status !== 200) return head;
    const { snapshot } = head;
    const preview = previewEquityPosting(
      snapshot,
      { stage: "execute", proposal: input.data },
      capacityDates,
    );
    if (!preview.ok) return previewFailure(preview, 409);

    return prepared(
      command,
      snapshot.companyId,
      snapshot.revision,
      async () => {
        signal.throwIfAborted();
        const committed = await rpc.writes.commitPosting(
          input.data,
          grant,
          signal,
        );
        if (committed.ok) return reply(committed.data);
        if (
          committed.error === "ambiguous" ||
          committed.error === "inaccessible"
        ) {
          signal.throwIfAborted();
          const recovered = await rpc.reads.recoverPosting(
            command,
            grant,
            signal,
          );
          if (recovered.ok) return reply(recovered.data);
          if (recovered.error !== "inaccessible")
            return { status: storageStatus[recovered.error] };
        }
        return { status: storageStatus[committed.error] };
      },
    );
  }

  const prepare: Prepare = async (command, grant, signal) => {
    signal.throwIfAborted();
    if (!matchesEquityCommandContext(command, { ...command, ...grant }))
      return { status: 403 };
    const permissions = getEquityPermissions({
      role: grant.role,
      workspace_scopes: grant.workspace_scopes,
    });
    if (command.command === "execute_approved") {
      if (!permissions.canApproveLedgerChange) return { status: 403 };
      return prepareExecution(command, grant, signal);
    }
    if (!permissions.canProposeLedgerChange) return { status: 403 };
    return prepareProposal(command, grant, signal);
  };

  return {
    propose_native: prepare,
    propose_import: prepare,
    execute_approved: prepare,
  };
}
