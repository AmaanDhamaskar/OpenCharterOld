import "server-only";

import {
  equityCommandSchema,
  equitySubmissionSha256,
  equityWireLimits,
  getEquityPermissions,
  membershipRoleSchema,
  workspaceScopeSchema,
  workspaceScopesSchema,
} from "@opencharter/core";
import { EquityLedgerReadError } from "@opencharter/core/server/equity-ledger";
import {
  validateOcfObject,
  type OcfObject,
} from "@opencharter/equity/validation";
import {
  decodeOcfJsonBytes,
  decodeOcfPackage,
} from "@opencharter/equity/server";
import { types } from "node:util";
import { z } from "zod";
import { EquityWorkerError, sendEquityCommand } from "./index";
import { readEquityProposalSelection } from "./ledger-read";

const messages = {
  invalid_request: "The Equity proposal is invalid.",
  unauthenticated: "Sign in to submit an Equity proposal.",
  forbidden: "Equity proposal access was denied.",
  changed: "Your Equity selection changed. Reload it before submitting.",
  cancelled: "The Equity proposal was cancelled before dispatch.",
  timeout: "The Equity proposal timed out before dispatch.",
  unavailable: "Equity proposal submission is unavailable.",
  uncertain:
    "The Equity proposal result is unconfirmed. Check the authoritative record.",
} as const;

export class EquityProposalSubmissionError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "EquityProposalSubmissionError";
  }
}

const invalid = () => new EquityProposalSubmissionError("invalid_request");
const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);
const bytes = z.custom<Uint8Array>((value) => {
  if (!types.isUint8Array(value)) return false;
  if (
    types.isSharedArrayBuffer(Reflect.get(typedArrayPrototype, "buffer", value))
  )
    return false;
  const length = Reflect.get(
    typedArrayPrototype,
    "byteLength",
    value,
  ) as number;
  return length > 0 && length <= equityWireLimits.sourceFrameBytes;
});

const files = z
  .custom<unknown[]>(
    (value) =>
      Array.isArray(value) && value.length <= equityWireLimits.importFiles,
  )
  .pipe(z.array(z.strictObject({ name: z.string(), bytes })).min(1))
  .refine((entries) => {
    let total = 0;
    for (const file of entries) {
      total += Reflect.get(
        typedArrayPrototype,
        "byteLength",
        file.bytes,
      ) as number;
      if (total > equityWireLimits.importSourceBytes) return false;
    }
    return true;
  });

const sharedInput = {
  // T56 validates the wire identity. T80 then verifies this entire continuation.
  selection: z.strictObject({
    companyId: z.string().length(36),
    userId: z.string().length(36),
    membershipId: z.string().length(36),
    membershipUpdatedAt: z.string().max(32),
    role: membershipRoleSchema,
    workspaceScopes: z
      .custom<unknown[]>(
        (value) =>
          Array.isArray(value) &&
          value.length <= workspaceScopeSchema.options.length,
      )
      .pipe(workspaceScopesSchema),
    revision: z.string().max(19),
  }),
  submissionId: z.string().length(36),
  evidence: z.unknown(),
};

const submissionInput = z.discriminatedUnion("kind", [
  z.strictObject({ ...sharedInput, kind: z.literal("native"), bytes }),
  z.strictObject({ ...sharedInput, kind: z.literal("import"), files }),
]);

function nativeObjects(bytes: Uint8Array): OcfObject[] {
  const decoded = decodeOcfJsonBytes(bytes);
  if (
    !decoded.ok ||
    !Array.isArray(decoded.value) ||
    decoded.value.length === 0 ||
    decoded.value.length > equityWireLimits.proposalObjects
  ) {
    throw invalid();
  }
  return decoded.value.map((item) => {
    const object = validateOcfObject(item);
    if (!object.ok) throw invalid();
    return object.value;
  });
}

function importObjects(files: { name: string; bytes: Uint8Array }[]) {
  const decoded = decodeOcfPackage(files);
  if (!decoded.ok) throw invalid();
  return decoded.value.objects;
}

function copyBytes(bytes: Uint8Array) {
  return Buffer.from(new Uint8Array(bytes));
}

function prepare(input: unknown) {
  const result = submissionInput.safeParse(input);
  if (!result.success) throw invalid();
  const { selection, submissionId, evidence } = result.data;
  const identity = {
    company_id: selection.companyId,
    actor_id: selection.userId,
    membership_id: selection.membershipId,
    membership_updated_at: selection.membershipUpdatedAt,
    expected_revision: selection.revision,
    submission_id: submissionId,
    evidence,
    submission_sha256: "0".repeat(64),
  };
  const source =
    result.data.kind === "native"
      ? { kind: "native" as const, bytes: copyBytes(result.data.bytes) }
      : {
          kind: "import" as const,
          files: result.data.files.map(({ name, bytes }) => ({
            name,
            bytes: copyBytes(bytes),
          })),
        };
  const wire = equityCommandSchema.safeParse(
    source.kind === "native"
      ? {
          ...identity,
          command: "propose_native",
          intent: "post_native",
          objects_base64url: source.bytes.toString("base64url"),
        }
      : {
          ...identity,
          command: "propose_import",
          intent: "import_ocf",
          files: source.files.map(({ name, bytes }) => ({
            name,
            bytes_base64url: bytes.toString("base64url"),
          })),
        },
  );
  if (!wire.success || wire.data.command === "execute_approved")
    throw invalid();
  const objects =
    source.kind === "native"
      ? nativeObjects(source.bytes)
      : importObjects(source.files);
  const ids = new Set<string>();
  const transactions = new Set<string>();
  for (const { id, object_type: type } of objects) {
    if (typeof id !== "string" || id.length === 0 || ids.has(id))
      throw invalid();
    ids.add(id);
    if (
      type.startsWith("TX_") ||
      type === "CE_STAKEHOLDER_STATUS" ||
      type === "CE_STAKEHOLDER_RELATIONSHIP"
    ) {
      transactions.add(id);
    }
  }
  if (
    wire.data.evidence.some(
      ({ transaction_id }) => !transactions.has(transaction_id),
    )
  )
    throw invalid();
  return { selection, command: wire.data };
}

/** Stage one review request using an exact prior selection and submission ID. */
export async function submitEquityProposal(
  input: unknown,
  signal?: AbortSignal,
) {
  if (signal?.aborted) throw new EquityProposalSubmissionError("cancelled");

  let draft: ReturnType<typeof prepare>;
  try {
    draft = prepare(input);
  } catch {
    throw invalid();
  }

  try {
    const command = {
      ...draft.command,
      submission_sha256: await equitySubmissionSha256(draft.command),
    };
    if (signal?.aborted) throw new EquityProposalSubmissionError("cancelled");

    const { selection, readSession } = await readEquityProposalSelection(
      draft.selection,
      signal,
    );
    if (
      !getEquityPermissions({
        role: selection.role,
        workspace_scopes: selection.workspaceScopes,
      }).canProposeLedgerChange
    ) {
      throw new EquityProposalSubmissionError("forbidden");
    }
    const response = await sendEquityCommand(command, signal, readSession);
    if (response.command === "execute_approved")
      throw new EquityProposalSubmissionError("uncertain");
    return { status: "proposed", receipt: response.receipt } as const;
  } catch (error) {
    if (error instanceof EquityWorkerError && error.code === "uncertain")
      throw new EquityProposalSubmissionError("uncertain");
    if (signal?.aborted) throw new EquityProposalSubmissionError("cancelled");
    if (error instanceof EquityProposalSubmissionError) throw error;
    if (
      error instanceof EquityWorkerError ||
      error instanceof EquityLedgerReadError
    )
      throw new EquityProposalSubmissionError(error.code);
    throw new EquityProposalSubmissionError("unavailable");
  }
}
